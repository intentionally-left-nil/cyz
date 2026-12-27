export const DEFAULT_OMLX_BASE_URL = "http://127.0.0.1:8000";

export type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OmlxClientOptions {
  baseUrl: string;
  fetchFn?: FetchFn;
}

export class OmlxApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "OmlxApiError";
    this.status = status;
    this.detail = detail;
  }
}

export type ServerHealthState = "running" | "loading" | "unreachable";

export interface OmlxHealth {
  state: ServerHealthState;
  defaultModel: string | null;
  modelCount: number | null;
  loadedCount: number | null;
  finalCeiling: number | null;
  currentModelMemory: number | null;
  error: string | null;
}

export interface OmlxModel {
  id: string;
  displayName: string;
  path: string;
  loaded: boolean;
  loading: boolean;
  type: string;
  format: string;
  sizeBytes: number;
  memoryBytes: number;
  pinned: boolean;
  isDefault: boolean;
}

export interface OmlxDownloadTask {
  taskId: string;
  repoId: string;
  status: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  error: string | null;
}

export interface OmlxActionResult {
  status: string;
  message: string;
}

export interface OmlxDeviceInfo {
  chipName: string | null;
  gpuCores: number | null;
  memoryGb: number | null;
  architecture: string | null;
  macosVersion: string | null;
  metalAvailable: boolean;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function extractErrorDetail(payload: unknown, fallback: string): string {
  const rec = asRecord(payload);
  if (!rec) return fallback;
  if (typeof rec.detail === "string" && rec.detail.length > 0) return rec.detail;
  const nestedError = asRecord(rec.error);
  if (nestedError && typeof nestedError.message === "string" && nestedError.message.length > 0) {
    return nestedError.message;
  }
  return fallback;
}

function normalizeModel(raw: unknown): OmlxModel {
  const m = asRecord(raw) ?? {};
  const settings = asRecord(m.settings);
  const id = asString(m.id, "unknown");
  return {
    id,
    displayName: asString(m.display_name, id),
    path: asString(m.model_path, asString(m.path)),
    loaded: Boolean(m.loaded),
    loading: Boolean(m.is_loading ?? m.loading),
    type: asString(m.model_type, asString(m.type, "llm")),
    format: asString(m.model_format, asString(m.format, "mlx")),
    sizeBytes: asNumber(m.estimated_size, asNumber(m.size_bytes)),
    memoryBytes: asNumber(m.actual_size, asNumber(m.memory_bytes)),
    pinned: Boolean(m.pinned ?? settings?.pinned),
    isDefault: Boolean(m.is_default),
  };
}

function normalizeDownloadTask(raw: unknown): OmlxDownloadTask {
  const t = asRecord(raw) ?? {};
  return {
    taskId: asString(t.task_id),
    repoId: asString(t.repo_id),
    status: asString(t.status, "unknown"),
    progress: asNumber(t.progress),
    downloadedBytes: asNumber(t.downloaded_size, asNumber(t.bytes_downloaded)),
    totalBytes: asNumber(t.total_size, asNumber(t.bytes_total)),
    speedBps: asNumber(t.speed_bps, asNumber(t.speed_bytes_per_sec)),
    error: asNullableString(t.error),
  };
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${value} ${units[idx]}` : `${value.toFixed(1)} ${units[idx]}`;
}

function unreachableHealth(error: string): OmlxHealth {
  return {
    state: "unreachable",
    defaultModel: null,
    modelCount: null,
    loadedCount: null,
    finalCeiling: null,
    currentModelMemory: null,
    error,
  };
}

function poolHealth(
  state: "running" | "loading",
  payload: Record<string, unknown> | null,
): OmlxHealth {
  const pool = asRecord(payload?.engine_pool);
  return {
    state,
    defaultModel: asNullableString(payload?.default_model),
    modelCount: asNullableNumber(pool?.model_count),
    loadedCount: asNullableNumber(pool?.loaded_count),
    finalCeiling: asNullableNumber(pool?.final_ceiling),
    currentModelMemory: asNullableNumber(pool?.current_model_memory),
    error: null,
  };
}

export function createOmlxClient({ baseUrl, fetchFn = fetch }: OmlxClientOptions) {
  const root = normalizeBaseUrl(baseUrl);

  async function requestJson(
    path: string,
    { apiKey, method = "GET", body }: { apiKey: string; method?: string; body?: unknown },
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetchFn(`${root}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      throw new OmlxApiError(
        response.status,
        extractErrorDetail(payload, `Request failed (${response.status})`),
      );
    }
    return payload;
  }

  return {
    async checkHealth(): Promise<OmlxHealth> {
      try {
        const response = await fetchFn(`${root}/health`, {
          method: "GET",
          headers: { Accept: "application/json" },
        });
        const payload = asRecord(await readJsonSafe(response));
        if (response.status === 503 && asString(payload?.status) === "loading") {
          return poolHealth("loading", payload);
        }
        if (!response.ok) {
          return unreachableHealth(
            extractErrorDetail(payload, `Health check failed (${response.status})`),
          );
        }
        return poolHealth("running", payload);
      } catch (err) {
        return unreachableHealth(
          err instanceof Error ? err.message : "Could not reach oMLX server",
        );
      }
    },

    async listModels(apiKey: string): Promise<OmlxModel[]> {
      const payload = asRecord(await requestJson("/admin/api/models", { apiKey }));
      const models = Array.isArray(payload?.models) ? payload.models : [];
      return models.map(normalizeModel);
    },

    async loadModel(apiKey: string, modelId: string): Promise<OmlxActionResult> {
      const payload = asRecord(
        await requestJson(`/admin/api/models/${encodeURIComponent(modelId)}/load`, {
          method: "POST",
          apiKey,
        }),
      );
      return {
        status: asString(payload?.status, "ok"),
        message: asString(payload?.message, `Loaded ${modelId}`),
      };
    },

    async unloadModel(apiKey: string, modelId: string): Promise<OmlxActionResult> {
      const payload = asRecord(
        await requestJson(`/admin/api/models/${encodeURIComponent(modelId)}/unload`, {
          method: "POST",
          apiKey,
        }),
      );
      return {
        status: asString(payload?.status, "ok"),
        message: asString(payload?.message, `Unloaded ${modelId}`),
      };
    },

    async reloadModels(apiKey: string): Promise<number> {
      const payload = asRecord(await requestJson("/admin/api/reload", { method: "POST", apiKey }));
      return asNumber(payload?.model_count);
    },

    async listHfTasks(apiKey: string): Promise<OmlxDownloadTask[]> {
      const payload = asRecord(await requestJson("/admin/api/hf/tasks", { apiKey }));
      const tasks = Array.isArray(payload?.tasks) ? payload.tasks : [];
      return tasks.map(normalizeDownloadTask);
    },

    async startHfDownload(
      apiKey: string,
      repoId: string,
      hfToken?: string,
    ): Promise<OmlxDownloadTask> {
      const body: Record<string, unknown> = { repo_id: repoId.trim() };
      const trimmedToken = hfToken?.trim();
      if (trimmedToken) {
        body.hf_token = trimmedToken;
      }
      const payload = asRecord(
        await requestJson("/admin/api/hf/download", {
          method: "POST",
          apiKey,
          body,
        }),
      );
      return normalizeDownloadTask(payload?.task);
    },

    async cancelHfTask(apiKey: string, taskId: string): Promise<void> {
      await requestJson(`/admin/api/hf/cancel/${encodeURIComponent(taskId)}`, {
        method: "POST",
        apiKey,
      });
    },

    async retryHfTask(apiKey: string, taskId: string): Promise<void> {
      await requestJson(`/admin/api/hf/retry/${encodeURIComponent(taskId)}`, {
        method: "POST",
        apiKey,
      });
    },

    async deleteHfTask(apiKey: string, taskId: string): Promise<void> {
      await requestJson(`/admin/api/hf/task/${encodeURIComponent(taskId)}`, {
        method: "DELETE",
        apiKey,
      });
    },

    async getDeviceInfo(apiKey: string): Promise<OmlxDeviceInfo> {
      const payload = asRecord(await requestJson("/admin/api/device-info", { apiKey }));
      return {
        chipName: asNullableString(payload?.chip_name),
        gpuCores: asNullableNumber(payload?.gpu_cores),
        memoryGb: asNullableNumber(payload?.memory_gb),
        architecture: asNullableString(payload?.architecture),
        macosVersion: asNullableString(payload?.macos_version),
        metalAvailable: Boolean(payload?.metal_available),
      };
    },
  };
}

export type OmlxClient = ReturnType<typeof createOmlxClient>;

/**
 * Unload any other currently loaded models before loading targetModelId,
 * ensuring only one model is resident at a time.
 */
export async function loadSingleModel(
  client: Pick<OmlxClient, "loadModel" | "unloadModel">,
  apiKey: string,
  targetModelId: string,
  models: readonly OmlxModel[],
): Promise<OmlxActionResult> {
  const others = models.filter((m) => m.loaded && m.id !== targetModelId);
  for (const other of others) {
    await client.unloadModel(apiKey, other.id);
  }
  const result = await client.loadModel(apiKey, targetModelId);
  if (others.length === 0) return result;
  const unloadedIds = others.map((m) => m.id).join(", ");
  return {
    status: result.status,
    message: `${result.message} (unloaded ${unloadedIds}).`,
  };
}
