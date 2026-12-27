import { Download, KeyRound, Loader2, RefreshCw, Server, Trash2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  ActionBanners,
  type AuthStatus,
  authTone,
  type BadgeTone,
  healthLabel,
  healthTone,
  INPUT_CLASS,
  isTaskActive,
  isTaskRetryable,
  ProgressBar,
  StatusBadge,
} from "@/components/omlx/primitives";
import { Button } from "@/components/ui/button";
import { useOmlxConnection } from "@/hooks/useOmlxConnection";
import { DEFAULT_OMLX_BASE_URL, type FetchFn, formatBytes, type OmlxModel } from "@/lib/omlxClient";
import type { ApiKeyStore } from "@/lib/omlxKeyStore";
import {
  evaluateModelFit,
  isModelInstalled,
  type ModelFit,
  RECOMMENDED_MODELS,
  resolveMemoryBudget,
} from "@/lib/recommendedModels";

export interface AdminProps {
  apiKeyStore?: ApiKeyStore;
  defaultBaseUrl?: string;
  fetchFn?: FetchFn;
}

function adminAuthLabel(status: AuthStatus): string {
  switch (status) {
    case "checking":
      return "Verifying...";
    case "valid":
      return "Valid";
    case "invalid":
      return "Invalid API key";
    case "error":
      return "Error";
    case "unverified":
      return "Not connected";
  }
}

function modelStatusLabel(model: OmlxModel): { text: string; tone: BadgeTone } {
  if (model.loading) return { text: "Loading", tone: "warn" };
  if (model.loaded) return { text: "Loaded", tone: "ok" };
  return { text: "Unloaded", tone: "muted" };
}

function fitBadge(fit: ModelFit): { text: string; tone: BadgeTone } {
  switch (fit) {
    case "fits":
      return { text: "Fits", tone: "ok" };
    case "tight":
      return { text: "Tight", tone: "warn" };
    case "too-large":
      return { text: "Too large", tone: "error" };
    case "unknown":
      return { text: "Fit unknown", tone: "muted" };
  }
}

export function Admin({
  apiKeyStore,
  defaultBaseUrl = DEFAULT_OMLX_BASE_URL,
  fetchFn,
}: AdminProps) {
  const omlx = useOmlxConnection({ apiKeyStore, defaultBaseUrl, fetchFn });
  const { connectedKey } = omlx;
  const [repoId, setRepoId] = useState("");
  const [hfToken, setHfToken] = useState("");

  async function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await omlx.connect(omlx.apiKeyInput);
  }

  async function handleStartDownload(key: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await omlx.startDownload(key, repoId.trim(), hfToken);
    if (ok) {
      setRepoId("");
      setHfToken("");
    }
  }

  const loadedCount = omlx.models.filter((m) => m.loaded).length;
  const totalCount =
    omlx.authStatus === "valid" ? omlx.models.length : (omlx.health?.modelCount ?? null);
  const displayedLoaded =
    omlx.authStatus === "valid" ? loadedCount : (omlx.health?.loadedCount ?? null);
  const memoryBudget = resolveMemoryBudget(omlx.health, omlx.deviceInfo);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">oMLX Admin</h1>
          <p className="text-muted-foreground">
            Check server status, verify your admin API key, manage loaded models, and download
            models from HuggingFace.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void omlx.refresh()}
          disabled={omlx.isRefreshing}
        >
          <RefreshCw className={omlx.isRefreshing ? "animate-spin" : undefined} />
          Refresh
        </Button>
      </div>

      {/* Status overview */}
      <section aria-label="Status overview" className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Server className="size-4 text-muted-foreground" />
              oMLX Server
            </span>
            <StatusBadge tone={healthTone(omlx.health)}>{healthLabel(omlx.health)}</StatusBadge>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {omlx.health?.state === "running" && omlx.health.currentModelMemory !== null
              ? `${formatBytes(omlx.health.currentModelMemory)}${
                  omlx.health.finalCeiling ? ` / ${formatBytes(omlx.health.finalCeiling)}` : ""
                } model memory`
              : (omlx.health?.error ??
                (omlx.health?.state === "loading" ? "Preloading pinned models." : omlx.baseUrl))}
          </p>
          {omlx.deviceInfo?.chipName && (
            <p className="mt-1 text-xs text-muted-foreground">
              {omlx.deviceInfo.chipName}
              {omlx.deviceInfo.memoryGb ? ` · ${omlx.deviceInfo.memoryGb} GB RAM` : ""}
            </p>
          )}
        </div>

        <div className="rounded-lg border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <KeyRound className="size-4 text-muted-foreground" />
              API Key
            </span>
            <StatusBadge tone={authTone(omlx.authStatus)}>
              {adminAuthLabel(omlx.authStatus)}
            </StatusBadge>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {omlx.authError ??
              (omlx.authStatus === "valid"
                ? "Authenticated for admin API routes."
                : "Kept in memory for this page session only.")}
          </p>
        </div>

        <div className="rounded-lg border bg-card p-4 text-card-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">Models</span>
            <StatusBadge tone={totalCount !== null ? "ok" : "muted"}>
              {displayedLoaded !== null && totalCount !== null
                ? `${displayedLoaded} / ${totalCount} loaded`
                : "Unknown"}
            </StatusBadge>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {omlx.health?.defaultModel
              ? `Default: ${omlx.health.defaultModel}`
              : "No default model reported."}
          </p>
        </div>
      </section>

      {/* Connection form */}
      <section className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Connection</h2>
          {omlx.authStatus === "valid" && (
            <Button variant="ghost" size="sm" onClick={omlx.disconnect}>
              Disconnect
            </Button>
          )}
        </div>
        <form
          onSubmit={(e) => void handleConnect(e)}
          className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        >
          <div className="space-y-1.5">
            <label htmlFor="omlx-base-url" className="text-xs font-medium text-muted-foreground">
              Server URL
            </label>
            <input
              id="omlx-base-url"
              type="url"
              value={omlx.baseUrl}
              onChange={(e) => omlx.setBaseUrl(e.target.value)}
              placeholder={DEFAULT_OMLX_BASE_URL}
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="omlx-api-key" className="text-xs font-medium text-muted-foreground">
              Admin API Key
            </label>
            <input
              id="omlx-api-key"
              type="password"
              autoComplete="off"
              value={omlx.apiKeyInput}
              onChange={(e) => omlx.setApiKeyInput(e.target.value)}
              placeholder="Enter admin API key"
              className={INPUT_CLASS}
            />
          </div>
          <Button type="submit" disabled={omlx.authStatus === "checking"}>
            {omlx.authStatus === "checking" && <Loader2 className="animate-spin" />}
            Connect
          </Button>
        </form>
      </section>

      <ActionBanners error={omlx.actionError} notice={omlx.actionNotice} />

      {/* Models section */}
      {connectedKey !== null && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Models</h2>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void omlx.reloadModels(connectedKey)}
              disabled={omlx.isReloading}
            >
              <RefreshCw className={omlx.isReloading ? "animate-spin" : undefined} />
              Reload models
            </Button>
          </div>

          {omlx.models.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              No models discovered on this server.
            </div>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {omlx.models.map((model) => {
                const status = modelStatusLabel(model);
                const isBusy = omlx.busyModelId === model.id;
                return (
                  <li
                    key={model.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">{model.displayName}</span>
                        <StatusBadge tone={status.tone}>{status.text}</StatusBadge>
                        {model.isDefault && <StatusBadge tone="muted">Default</StatusBadge>}
                        {model.pinned && <StatusBadge tone="muted">Pinned</StatusBadge>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {model.id} · {model.type.toUpperCase()} · {model.format} ·{" "}
                        {model.loaded && model.memoryBytes > 0
                          ? `${formatBytes(model.memoryBytes)} in memory`
                          : formatBytes(model.sizeBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {model.loaded ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={omlx.busyModelId !== null || model.loading}
                          onClick={() =>
                            void omlx.performModelAction(connectedKey, model, "unload")
                          }
                          aria-label={`Unload ${model.id}`}
                        >
                          {isBusy && <Loader2 className="animate-spin" />}
                          Unload
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          disabled={omlx.busyModelId !== null || model.loading}
                          onClick={() => void omlx.performModelAction(connectedKey, model, "load")}
                          aria-label={`Load ${model.id}`}
                        >
                          {isBusy && <Loader2 className="animate-spin" />}
                          Load
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Recommended vision models section */}
      {connectedKey !== null && (
        <section className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Recommended Vision Models</h2>
            <p className="text-sm text-muted-foreground">
              Image-capable MLX models checked against{" "}
              {memoryBudget.bytes !== null
                ? `${formatBytes(memoryBudget.bytes)} ${
                    memoryBudget.source === "ceiling"
                      ? "oMLX memory ceiling"
                      : "estimated usable RAM"
                  }`
                : "this machine (memory stats unavailable)"}
              .
            </p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {RECOMMENDED_MODELS.map((rec) => {
              const fit = evaluateModelFit(rec, memoryBudget.bytes);
              const badge = fitBadge(fit);
              const installed = isModelInstalled(rec, omlx.models);
              const downloading = omlx.activeTaskByRepo.has(rec.repoId.toLowerCase());
              return (
                <li
                  key={rec.repoId}
                  className="flex flex-col justify-between gap-3 rounded-lg border bg-card p-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{rec.name}</span>
                      <StatusBadge tone="muted">Vision</StatusBadge>
                      <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
                      {installed && <StatusBadge tone="ok">Installed</StatusBadge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{rec.description}</p>
                    <p className="text-xs text-muted-foreground">
                      <code className="break-all">{rec.repoId}</code>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      ~{formatBytes(rec.diskSizeBytes)} download · ~
                      {formatBytes(rec.estimatedMemoryBytes)} memory
                    </p>
                  </div>
                  <div>
                    <Button
                      size="sm"
                      variant={fit === "too-large" ? "outline" : "default"}
                      disabled={omlx.isStartingDownload || installed || downloading}
                      onClick={() => void omlx.startDownload(connectedKey, rec.repoId)}
                      aria-label={`Download ${rec.name}`}
                    >
                      <Download />
                      {installed ? "Installed" : downloading ? "Downloading..." : "Download"}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Downloads section */}
      {connectedKey !== null && (
        <section className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Model Downloads</h2>
            <p className="text-sm text-muted-foreground">
              Download models directly on the server via the oMLX HuggingFace admin API (
              <code className="text-xs">/admin/api/hf/download</code>).
            </p>
          </div>

          <form
            onSubmit={(e) => void handleStartDownload(connectedKey, e)}
            className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-[1.4fr_1fr_auto] sm:items-end"
          >
            <div className="space-y-1.5">
              <label htmlFor="hf-repo-id" className="text-xs font-medium text-muted-foreground">
                HuggingFace Repo ID
              </label>
              <input
                id="hf-repo-id"
                type="text"
                value={repoId}
                onChange={(e) => setRepoId(e.target.value)}
                placeholder="mlx-community/Qwen2.5-VL-7B-Instruct-4bit"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="hf-token" className="text-xs font-medium text-muted-foreground">
                HF Token (optional)
              </label>
              <input
                id="hf-token"
                type="password"
                autoComplete="off"
                value={hfToken}
                onChange={(e) => setHfToken(e.target.value)}
                placeholder="For gated repos"
                className={INPUT_CLASS}
              />
            </div>
            <Button type="submit" disabled={omlx.isStartingDownload || !repoId.trim()}>
              {omlx.isStartingDownload ? <Loader2 className="animate-spin" /> : <Download />}
              Download
            </Button>
          </form>

          {omlx.tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">No download tasks.</p>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {omlx.tasks.map((task) => {
                const isBusy = omlx.busyTaskId === task.taskId;
                const isActive = isTaskActive(task.status);
                const isRetryable = isTaskRetryable(task.status);
                return (
                  <li key={task.taskId} className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{task.repoId}</span>
                          <StatusBadge
                            tone={
                              task.status === "completed" ? "ok" : isRetryable ? "error" : "warn"
                            }
                          >
                            {task.status}
                          </StatusBadge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {task.progress.toFixed(1)}% · {formatBytes(task.downloadedBytes)} /{" "}
                          {formatBytes(task.totalBytes)}
                          {task.speedBps > 0 ? ` · ${formatBytes(task.speedBps)}/s` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isActive && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                              void omlx.performTaskAction(connectedKey, task.taskId, "cancel")
                            }
                            aria-label={`Cancel ${task.repoId}`}
                          >
                            <X />
                            Cancel
                          </Button>
                        )}
                        {isRetryable && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                              void omlx.performTaskAction(connectedKey, task.taskId, "retry")
                            }
                            aria-label={`Retry ${task.repoId}`}
                          >
                            <RefreshCw />
                            Retry
                          </Button>
                        )}
                        {!isActive && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                              void omlx.performTaskAction(connectedKey, task.taskId, "delete")
                            }
                            aria-label={`Remove ${task.repoId}`}
                          >
                            <Trash2 />
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                    <ProgressBar
                      value={task.progress}
                      label={`Download progress for ${task.repoId}`}
                    />
                    {task.error && <p className="text-xs text-destructive">{task.error}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
