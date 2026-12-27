import { describe, expect, test } from "@rstest/core";
import {
  createOmlxClient,
  type FetchFn,
  formatBytes,
  loadSingleModel,
  OmlxApiError,
  type OmlxModel,
} from "./omlxClient";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("formatBytes", () => {
  test("formats zero, bytes, KB, MB, GB, and TB", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe("2.0 GB");
    expect(formatBytes(3 * 1024 ** 4)).toBe("3.0 TB");
  });
});

describe("createOmlxClient.checkHealth", () => {
  test("returns running when /health returns 200", async () => {
    const fetchFn: FetchFn = async (url) => {
      expect(url).toBe("http://127.0.0.1:8000/health");
      return jsonResponse({
        status: "healthy",
        default_model: "Qwen2.5-VL-7B",
        engine_pool: {
          model_count: 4,
          loaded_count: 2,
          final_ceiling: 30_000_000_000,
          current_model_memory: 10_000_000_000,
        },
      });
    };
    const client = createOmlxClient({ baseUrl: "http://127.0.0.1:8000///", fetchFn });
    const result = await client.checkHealth();
    expect(result).toEqual({
      state: "running",
      defaultModel: "Qwen2.5-VL-7B",
      modelCount: 4,
      loadedCount: 2,
      finalCeiling: 30_000_000_000,
      currentModelMemory: 10_000_000_000,
      error: null,
    });
  });

  test("returns loading when /health returns 503 with status loading", async () => {
    const fetchFn: FetchFn = async () =>
      jsonResponse(
        {
          status: "loading",
          default_model: "Qwen2.5-VL-7B",
          engine_pool: { model_count: 2, loaded_count: 0 },
        },
        503,
      );
    const client = createOmlxClient({ baseUrl: "http://127.0.0.1:8000", fetchFn });
    const result = await client.checkHealth();
    expect(result.state).toBe("loading");
    expect(result.modelCount).toBe(2);
    expect(result.finalCeiling).toBeNull();
  });

  test("returns unreachable on non-ok response", async () => {
    const fetchFn: FetchFn = async () => jsonResponse({ detail: "Bad gateway" }, 502);
    const client = createOmlxClient({ baseUrl: "http://127.0.0.1:8000", fetchFn });
    const result = await client.checkHealth();
    expect(result.state).toBe("unreachable");
    expect(result.error).toBe("Bad gateway");
  });

  test("returns unreachable on network error or non-Error throw", async () => {
    const errClient = createOmlxClient({
      baseUrl: "http://127.0.0.1:8000",
      fetchFn: async () => {
        throw new Error("Connection refused");
      },
    });
    expect((await errClient.checkHealth()).error).toBe("Connection refused");

    const strClient = createOmlxClient({
      baseUrl: "http://127.0.0.1:8000",
      fetchFn: async () => {
        throw "offline";
      },
    });
    expect((await strClient.checkHealth()).error).toBe("Could not reach oMLX server");
  });

  test("falls back cleanly when /health returns invalid JSON", async () => {
    const fetchFn: FetchFn = async () => new Response("nope", { status: 500 });
    const client = createOmlxClient({ baseUrl: "http://127.0.0.1:8000", fetchFn });
    const result = await client.checkHealth();
    expect(result.state).toBe("unreachable");
    expect(result.error).toBe("Health check failed (500)");
  });
});

describe("createOmlxClient authenticated routes", () => {
  test("normalizes both real oMLX and mock-omlx model payloads", async () => {
    const fetchFn: FetchFn = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer my-key");
      return jsonResponse({
        models: [
          {
            id: "real-model",
            display_name: "Real Model",
            model_path: "/models/real",
            loaded: true,
            is_loading: false,
            model_type: "vlm",
            model_format: "mlx",
            estimated_size: 5000,
            actual_size: 6000,
            pinned: true,
            is_default: true,
          },
          {
            id: "mock-model",
            path: "/models/mock",
            loaded: false,
            loading: true,
            type: "llm",
            format: "gguf",
            size_bytes: 1000,
            memory_bytes: 0,
            settings: { pinned: true },
          },
          null,
        ],
      });
    };
    const client = createOmlxClient({ baseUrl: "http://localhost:8000", fetchFn });
    const models = await client.listModels("my-key");
    expect(models[0]).toEqual({
      id: "real-model",
      displayName: "Real Model",
      path: "/models/real",
      loaded: true,
      loading: false,
      type: "vlm",
      format: "mlx",
      sizeBytes: 5000,
      memoryBytes: 6000,
      pinned: true,
      isDefault: true,
    });
    expect(models[1]).toEqual({
      id: "mock-model",
      displayName: "mock-model",
      path: "/models/mock",
      loaded: false,
      loading: true,
      type: "llm",
      format: "gguf",
      sizeBytes: 1000,
      memoryBytes: 0,
      pinned: true,
      isDefault: false,
    });
    expect(models[2]?.id).toBe("unknown");
  });

  test("handles non-array models and tasks payloads", async () => {
    const fetchFn: FetchFn = async () => jsonResponse({});
    const client = createOmlxClient({ baseUrl: "http://localhost:8000", fetchFn });
    expect(await client.listModels("k")).toEqual([]);
    expect(await client.listHfTasks("k")).toEqual([]);
  });

  test("throws OmlxApiError with detail, nested error.message, or status fallback", async () => {
    const detailClient = createOmlxClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async () => jsonResponse({ detail: "Invalid API key" }, 401),
    });
    await expect(detailClient.listModels("bad")).rejects.toMatchObject({
      name: "OmlxApiError",
      status: 401,
      detail: "Invalid API key",
    });

    const nestedClient = createOmlxClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async () => jsonResponse({ error: { message: "Model busy" } }, 409),
    });
    await expect(nestedClient.loadModel("k", "m1")).rejects.toBeInstanceOf(OmlxApiError);
    await expect(nestedClient.loadModel("k", "m1")).rejects.toMatchObject({
      status: 409,
      detail: "Model busy",
    });

    const emptyErrClient = createOmlxClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async () => jsonResponse({}, 500),
    });
    await expect(emptyErrClient.reloadModels("k")).rejects.toMatchObject({
      status: 500,
      detail: "Request failed (500)",
    });
  });

  test("loadModel, unloadModel, and reloadModels hit the expected endpoints", async () => {
    const calls: string[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      calls.push(`${init?.method} ${String(url)}`);
      if (String(url).endsWith("/load")) return jsonResponse({});
      if (String(url).endsWith("/unload")) {
        return jsonResponse({ status: "unloading", message: "Aborting" }, 202);
      }
      return jsonResponse({ model_count: 3 });
    };
    const client = createOmlxClient({ baseUrl: "http://localhost:8000", fetchFn });
    expect(await client.loadModel("k", "a/b")).toEqual({ status: "ok", message: "Loaded a/b" });
    expect(await client.unloadModel("k", "a/b")).toEqual({
      status: "unloading",
      message: "Aborting",
    });
    expect(await client.reloadModels("k")).toBe(3);
    expect(calls).toEqual([
      "POST http://localhost:8000/admin/api/models/a%2Fb/load",
      "POST http://localhost:8000/admin/api/models/a%2Fb/unload",
      "POST http://localhost:8000/admin/api/reload",
    ]);
  });

  test("supports HuggingFace download endpoints and normalizes task fields", async () => {
    const seenBodies: unknown[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      const u = String(url);
      if (init?.body) seenBodies.push(JSON.parse(String(init.body)));
      if (u.endsWith("/hf/tasks")) {
        return jsonResponse({
          tasks: [
            {
              task_id: "t1",
              repo_id: "mlx-community/m1",
              status: "downloading",
              progress: 50,
              downloaded_size: 100,
              total_size: 200,
              speed_bps: 10,
              error: null,
            },
            {
              task_id: "t2",
              repo_id: "mlx-community/m2",
              status: "failed",
              progress: 10,
              bytes_downloaded: 50,
              bytes_total: 500,
              speed_bytes_per_sec: 0,
              error: "disk full",
            },
            null,
          ],
        });
      }
      if (u.endsWith("/hf/download")) {
        return jsonResponse({
          task: {
            task_id: "t3",
            repo_id: "mlx-community/m3",
            status: "queued",
            progress: 0,
          },
        });
      }
      return jsonResponse({ success: true });
    };
    const client = createOmlxClient({ baseUrl: "http://localhost:8000", fetchFn });
    const tasks = await client.listHfTasks("k");
    expect(tasks[0]).toEqual({
      taskId: "t1",
      repoId: "mlx-community/m1",
      status: "downloading",
      progress: 50,
      downloadedBytes: 100,
      totalBytes: 200,
      speedBps: 10,
      error: null,
    });
    expect(tasks[1]?.downloadedBytes).toBe(50);
    expect(tasks[1]?.totalBytes).toBe(500);
    expect(tasks[1]?.error).toBe("disk full");
    expect(tasks[2]?.status).toBe("unknown");

    const created = await client.startHfDownload("k", " mlx-community/m3 ", " hf_tok ");
    expect(created.taskId).toBe("t3");
    await client.startHfDownload("k", "mlx-community/m4", "   ");
    expect(seenBodies).toEqual([
      { repo_id: "mlx-community/m3", hf_token: "hf_tok" },
      { repo_id: "mlx-community/m4" },
    ]);

    await client.cancelHfTask("k", "t1");
    await client.retryHfTask("k", "t2");
    await client.deleteHfTask("k", "t2");
  });

  test("getDeviceInfo normalizes hardware metadata", async () => {
    const client = createOmlxClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async (url) => {
        expect(url).toBe("http://localhost:8000/admin/api/device-info");
        return jsonResponse({
          chip_name: "Apple M4 Max",
          gpu_cores: 40,
          memory_gb: 64,
          architecture: "arm64",
          macos_version: "15.4",
          metal_available: true,
        });
      },
    });
    expect(await client.getDeviceInfo("k")).toEqual({
      chipName: "Apple M4 Max",
      gpuCores: 40,
      memoryGb: 64,
      architecture: "arm64",
      macosVersion: "15.4",
      metalAvailable: true,
    });
  });

  test("loadSingleModel unloads other loaded models before loading target", async () => {
    const calls: string[] = [];
    const client = {
      unloadModel: async (_key: string, id: string) => {
        calls.push(`unload:${id}`);
        return { status: "ok", message: `Unloaded ${id}` };
      },
      loadModel: async (_key: string, id: string) => {
        calls.push(`load:${id}`);
        return { status: "ok", message: `Loaded ${id}` };
      },
    };
    const makeModel = (id: string, loaded: boolean): OmlxModel => ({
      id,
      displayName: id,
      path: `/models/${id}`,
      loaded,
      loading: false,
      type: "vlm",
      format: "mlx",
      sizeBytes: 1,
      memoryBytes: 0,
      pinned: false,
      isDefault: false,
    });

    const alone = await loadSingleModel(client, "k", "m1", [makeModel("m1", false)]);
    expect(alone).toEqual({ status: "ok", message: "Loaded m1" });
    expect(calls).toEqual(["load:m1"]);

    calls.length = 0;
    const switched = await loadSingleModel(client, "k", "m2", [
      makeModel("m1", true),
      makeModel("m2", false),
      makeModel("m3", true),
    ]);
    expect(switched).toEqual({
      status: "ok",
      message: "Loaded m2 (unloaded m1, m3).",
    });
    expect(calls).toEqual(["unload:m1", "unload:m3", "load:m2"]);
  });
});
