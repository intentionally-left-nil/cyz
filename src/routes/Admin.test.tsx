import { describe, expect, test } from "@rstest/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FetchFn } from "@/lib/omlxClient";
import { createMemoryApiKeyStore } from "@/lib/omlxKeyStore";
import { Admin } from "./Admin";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeMockFetch(overrides?: {
  health?: () => Promise<Response>;
  models?: () => Promise<Response>;
  tasks?: () => Promise<Response>;
  load?: (id: string) => Promise<Response>;
  unload?: (id: string) => Promise<Response>;
  reload?: () => Promise<Response>;
  download?: () => Promise<Response>;
  cancelTask?: () => Promise<Response>;
  retryTask?: () => Promise<Response>;
  deleteTask?: () => Promise<Response>;
  deviceInfo?: () => Promise<Response>;
}): FetchFn {
  return async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;

    if (url.endsWith("/health")) {
      return overrides?.health
        ? overrides.health()
        : jsonResponse({
            status: "healthy",
            default_model: "Qwen2.5-VL-7B",
            engine_pool: {
              model_count: 2,
              loaded_count: 1,
              final_ceiling: 32 * 1024 ** 3,
              current_model_memory: 6 * 1024 ** 3,
            },
          });
    }

    if (url.endsWith("/admin/api/models") && method === "GET") {
      if (auth !== "Bearer good-key") {
        return jsonResponse({ detail: "Invalid API key" }, 401);
      }
      return overrides?.models
        ? overrides.models()
        : jsonResponse({
            models: [
              {
                id: "m-loaded",
                display_name: "Loaded Model",
                loaded: true,
                is_loading: false,
                model_type: "vlm",
                model_format: "mlx",
                estimated_size: 5 * 1024 ** 3,
                actual_size: 6 * 1024 ** 3,
                pinned: true,
                is_default: true,
              },
              {
                id: "m-unloaded",
                display_name: "Unloaded Model",
                loaded: false,
                is_loading: false,
                model_type: "llm",
                model_format: "mlx",
                estimated_size: 4 * 1024 ** 3,
                actual_size: 0,
                pinned: false,
                is_default: false,
              },
              {
                id: "m-loading",
                display_name: "Loading Model",
                loaded: false,
                is_loading: true,
                model_type: "llm",
                model_format: "mlx",
                estimated_size: 4 * 1024 ** 3,
                actual_size: 0,
              },
            ],
          });
    }

    if (url.endsWith("/admin/api/hf/tasks")) {
      return overrides?.tasks
        ? overrides.tasks()
        : jsonResponse({
            tasks: [
              {
                task_id: "t-active",
                repo_id: "org/active",
                status: "downloading",
                progress: 40,
                downloaded_size: 400,
                total_size: 1000,
                speed_bps: 100,
                error: null,
              },
              {
                task_id: "t-failed",
                repo_id: "org/failed",
                status: "failed",
                progress: 12,
                downloaded_size: 120,
                total_size: 1000,
                speed_bps: 0,
                error: "Network reset",
              },
              {
                task_id: "t-done",
                repo_id: "org/done",
                status: "completed",
                progress: 100,
                downloaded_size: 1000,
                total_size: 1000,
                speed_bps: 0,
                error: null,
              },
            ],
          });
    }

    if (url.endsWith("/load")) {
      return overrides?.load
        ? overrides.load(url)
        : jsonResponse({ status: "ok", message: "Loaded m-unloaded" });
    }
    if (url.endsWith("/unload")) {
      return overrides?.unload
        ? overrides.unload(url)
        : jsonResponse({ status: "ok", message: "Unloaded m-loaded" });
    }
    if (url.endsWith("/admin/api/reload")) {
      return overrides?.reload ? overrides.reload() : jsonResponse({ model_count: 3 });
    }
    if (url.endsWith("/admin/api/hf/download")) {
      return overrides?.download
        ? overrides.download()
        : jsonResponse({
            task: { task_id: "t-new", repo_id: "org/new", status: "queued", progress: 0 },
          });
    }
    if (url.includes("/hf/cancel/")) {
      return overrides?.cancelTask ? overrides.cancelTask() : jsonResponse({ success: true });
    }
    if (url.includes("/hf/retry/")) {
      return overrides?.retryTask ? overrides.retryTask() : jsonResponse({ success: true });
    }
    if (url.includes("/hf/task/")) {
      return overrides?.deleteTask ? overrides.deleteTask() : jsonResponse({ success: true });
    }
    if (url.endsWith("/admin/api/device-info")) {
      return overrides?.deviceInfo
        ? overrides.deviceInfo()
        : jsonResponse({
            chip_name: "Apple M4 Max",
            gpu_cores: 40,
            memory_gb: 64,
            architecture: "arm64",
            macos_version: "15.4",
            metal_available: true,
          });
    }

    return jsonResponse({ detail: "Not found" }, 404);
  };
}

describe("Admin route", () => {
  test("detects running server and asks for API key", async () => {
    render(<Admin fetchFn={makeMockFetch()} />);
    await waitFor(() => expect(screen.getByText("Running")).toBeInTheDocument());
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    expect(screen.getByText("1 / 2 loaded")).toBeInTheDocument();
    expect(screen.getByText(/Default: Qwen2\.5-VL-7B/)).toBeInTheDocument();
    expect(screen.getByText(/6\.0 GB \/ 32\.0 GB model memory/)).toBeInTheDocument();
  });

  test("handles loading and unreachable server states", async () => {
    const { rerender } = render(
      <Admin
        fetchFn={makeMockFetch({
          health: async () => jsonResponse({ status: "loading" }, 503),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Starting up")).toBeInTheDocument());
    expect(screen.getByText("Preloading pinned models.")).toBeInTheDocument();

    rerender(
      <Admin
        fetchFn={makeMockFetch({
          health: async () => {
            throw new Error("Server offline");
          },
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Unreachable")).toBeInTheDocument());
    expect(screen.getByText("Server offline")).toBeInTheDocument();
  });

  test("handles running server without ceiling or default model", async () => {
    render(
      <Admin
        fetchFn={makeMockFetch({
          health: async () =>
            jsonResponse({
              status: "healthy",
              default_model: null,
              engine_pool: {
                model_count: 1,
                loaded_count: 0,
                final_ceiling: 0,
                current_model_memory: 0,
              },
            }),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Running")).toBeInTheDocument());
    expect(screen.getByText("0 B model memory")).toBeInTheDocument();
    expect(screen.getByText("No default model reported.")).toBeInTheDocument();
  });

  test("validates empty key, invalid key, and non-401 auth errors", async () => {
    const store = createMemoryApiKeyStore();
    const { unmount } = render(<Admin apiKeyStore={store} fetchFn={makeMockFetch()} />);

    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(screen.getByText("Enter an admin API key.")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Admin API Key"), "wrong-key");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(screen.getAllByText("Invalid API key").length).toBeGreaterThan(0));
    unmount();

    render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          models: async () => jsonResponse({ detail: "Boom" }, 500),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Error")).toBeInTheDocument());
    expect(screen.getByText("Boom")).toBeInTheDocument();
  });

  test("connects with stored key, shows models and tasks, and handles actions", async () => {
    const store = createMemoryApiKeyStore("good-key");
    render(<Admin apiKeyStore={store} fetchFn={makeMockFetch()} />);

    await waitFor(() => expect(screen.getByText("Valid")).toBeInTheDocument());
    expect(screen.getByText("Loaded Model")).toBeInTheDocument();
    expect(screen.getByText("Unloaded Model")).toBeInTheDocument();
    expect(screen.getByText("Loading Model")).toBeInTheDocument();
    expect(screen.getByText("Default")).toBeInTheDocument();
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    expect(screen.getByText("org/active")).toBeInTheDocument();
    expect(screen.getByText("Network reset")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Load m-unloaded" }));
    await waitFor(() =>
      expect(screen.getByText("Loaded m-unloaded (unloaded m-loaded).")).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "Unload m-loaded" }));
    await waitFor(() => expect(screen.getByText("Unloaded m-loaded")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Reload models" }));
    await waitFor(() =>
      expect(screen.getByText("Rescanned models (3 found).")).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText("Valid")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("HuggingFace Repo ID"), "org/new");
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(screen.getByText("Started download for org/new.")).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "Cancel org/active" }));
    await userEvent.click(screen.getByRole("button", { name: "Retry org/failed" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove org/done" }));

    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    expect(store.get()).toBeNull();
  });

  test("handles empty models list, empty tasks list, and task fetch failure", async () => {
    render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          models: async () => jsonResponse({ models: [] }),
          tasks: async () => jsonResponse({ detail: "Downloader unavailable" }, 503),
          deviceInfo: async () => jsonResponse({ detail: "Device info unavailable" }, 503),
        })}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("No models discovered on this server.")).toBeInTheDocument(),
    );
    expect(screen.getByText("No download tasks.")).toBeInTheDocument();
  });

  test("shows error alerts when model, reload, download, or task actions fail", async () => {
    render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          load: async () => jsonResponse({ detail: "Insufficient memory" }, 507),
          reload: async () => jsonResponse({ detail: "Reload failed" }, 500),
          download: async () => jsonResponse({ detail: "Invalid repo" }, 400),
          cancelTask: async () => {
            throw "cancel exploded";
          },
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Valid")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Load m-unloaded" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Insufficient memory"));

    await userEvent.click(screen.getByRole("button", { name: "Reload models" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Reload failed"));

    await userEvent.type(screen.getByLabelText("HuggingFace Repo ID"), "bad/repo");
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Invalid repo"));

    await userEvent.click(screen.getByRole("button", { name: "Cancel org/active" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Unexpected error"));
  });

  test("updates server URL input before connecting", async () => {
    const seenUrls: string[] = [];
    const fetchFn: FetchFn = async (url) => {
      seenUrls.push(String(url));
      return jsonResponse({ status: "healthy" });
    };
    render(<Admin defaultBaseUrl="http://127.0.0.1:8000" fetchFn={fetchFn} />);
    await waitFor(() => expect(screen.getByText("Running")).toBeInTheDocument());

    const input = screen.getByLabelText("Server URL");
    await userEvent.clear(input);
    await userEvent.type(input, "http://127.0.0.1:9000");
    await waitFor(() =>
      expect(seenUrls.some((u) => u.startsWith("http://127.0.0.1:9000/health"))).toBe(true),
    );
  });

  test("shows verifying state, refreshes without key, and handles unmount mid-health", async () => {
    let resolveHealth!: (res: Response) => void;
    const pendingHealth = new Promise<Response>((resolve) => {
      resolveHealth = resolve;
    });
    const { unmount } = render(<Admin fetchFn={makeMockFetch({ health: () => pendingHealth })} />);
    unmount();
    resolveHealth(jsonResponse({ status: "healthy" }));

    let resolveModels!: (res: Response) => void;
    const pendingModels = new Promise<Response>((resolve) => {
      resolveModels = resolve;
    });
    render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          models: () => pendingModels,
          download: async () => jsonResponse({ task: { task_id: "t-fallback", status: "queued" } }),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Verifying...")).toBeInTheDocument());
    resolveModels(jsonResponse({ models: [] }));
    await waitFor(() => expect(screen.getByText("Valid")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("HuggingFace Repo ID"), "org/fallback");
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(screen.getByText("Started download for org/fallback.")).toBeInTheDocument(),
    );
  });

  test("refresh without stored key checks health only", async () => {
    render(<Admin fetchFn={makeMockFetch()} />);
    await waitFor(() => expect(screen.getByText("Running")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText("Not connected")).toBeInTheDocument());
  });

  test("shows recommended vision models with fit badges, installed/downloading states, and download button", async () => {
    render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          health: async () =>
            jsonResponse({
              status: "healthy",
              default_model: null,
              engine_pool: {
                model_count: 1,
                loaded_count: 0,
                final_ceiling: 10 * 1024 ** 3,
                current_model_memory: 0,
              },
            }),
          models: async () =>
            jsonResponse({
              models: [
                {
                  id: "gemma-4-e4b-it-4bit",
                  display_name: "Gemma 4 E4B Local",
                  loaded: false,
                  is_loading: false,
                  model_type: "vlm",
                  model_format: "mlx",
                  estimated_size: 5 * 1024 ** 3,
                  actual_size: 0,
                },
              ],
            }),
          tasks: async () =>
            jsonResponse({
              tasks: [
                {
                  task_id: "t-ink",
                  repo_id: "mlx-community/Inkling-2-Mini-oQ4e-mtp",
                  status: "downloading",
                  progress: 20,
                  downloaded_size: 100,
                  total_size: 500,
                  speed_bps: 10,
                  error: null,
                },
              ],
            }),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText("Recommended Vision Models")).toBeInTheDocument());
    expect(screen.getByText("Apple M4 Max · 64 GB RAM")).toBeInTheDocument();
    expect(screen.getByText("Fits")).toBeInTheDocument();
    expect(screen.getByText("Tight")).toBeInTheDocument();
    expect(screen.getAllByText("Too large").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Download Gemma 4 E4B" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Download Inkling-2-Mini (oQ4e + MTP)" }),
    ).toBeDisabled();

    await userEvent.click(
      screen.getByRole("button", { name: "Download Gemma 4 12B (OptiQ 4-bit)" }),
    );
    await waitFor(() =>
      expect(screen.getByText("Started download for org/new.")).toBeInTheDocument(),
    );
  });

  test("falls back to device RAM or unknown fit when ceiling or device info is missing", async () => {
    const { unmount } = render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          health: async () => jsonResponse({ status: "healthy" }),
          deviceInfo: async () => jsonResponse({ chip_name: "Apple M2", memory_gb: 16 }),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText(/estimated usable RAM/)).toBeInTheDocument());
    expect(screen.getByText("Apple M2 · 16 GB RAM")).toBeInTheDocument();
    unmount();

    render(
      <Admin
        apiKeyStore={createMemoryApiKeyStore("good-key")}
        fetchFn={makeMockFetch({
          health: async () => jsonResponse({ status: "healthy" }),
          deviceInfo: async () => jsonResponse({ chip_name: "Apple M1" }),
        })}
      />,
    );
    await waitFor(() => expect(screen.getByText(/memory stats unavailable/)).toBeInTheDocument());
    expect(screen.getAllByText("Fit unknown").length).toBeGreaterThan(0);
    expect(screen.getByText("Apple M1")).toBeInTheDocument();
  });
});
