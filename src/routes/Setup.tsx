import {
  AlertCircle,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  Server,
  X,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import {
  ActionBanners,
  type AuthStatus,
  authTone,
  type BadgeTone,
  healthLabel,
  healthTone,
  INPUT_CLASS,
  ProgressBar,
  StatusBadge,
} from "@/components/omlx/primitives";
import { Button } from "@/components/ui/button";
import { useOmlxConnection } from "@/hooks/useOmlxConnection";
import { DEFAULT_OMLX_BASE_URL, type FetchFn, formatBytes } from "@/lib/omlxClient";
import type { ApiKeyStore } from "@/lib/omlxKeyStore";
import {
  classifyLoadability,
  isModelInstalled,
  type ModelLoadability,
  RECOMMENDED_MODELS,
  resolveMemorySnapshot,
  withReclaimedMemory,
} from "@/lib/recommendedModels";

export interface SetupProps {
  apiKeyStore?: ApiKeyStore;
  defaultBaseUrl?: string;
  fetchFn?: FetchFn;
}

function setupAuthLabel(status: AuthStatus): string {
  switch (status) {
    case "valid":
      return "Connected";
    case "checking":
      return "Verifying...";
    case "invalid":
      return "Invalid key";
    case "error":
      return "Error";
    case "unverified":
      return "Required";
  }
}

function loadabilityBadge(loadability: ModelLoadability): { text: string; tone: BadgeTone } {
  switch (loadability) {
    case "loadable":
      return { text: "Ready to load", tone: "ok" };
    case "needs-free-ram":
      return { text: "Needs free RAM", tone: "warn" };
    case "unavailable":
      return { text: "Unavailable", tone: "error" };
    case "unknown":
      return { text: "RAM unknown", tone: "muted" };
  }
}

function StepIndicator({ done, active }: { done: boolean; active: boolean }) {
  if (done) return <CheckCircle2 className="size-4 shrink-0 text-foreground" />;
  if (active) return <AlertCircle className="size-4 shrink-0 text-muted-foreground" />;
  return <span className="size-4 shrink-0 rounded-full border border-muted-foreground/40" />;
}

export function Setup({
  apiKeyStore,
  defaultBaseUrl = DEFAULT_OMLX_BASE_URL,
  fetchFn,
}: SetupProps) {
  const omlx = useOmlxConnection({ apiKeyStore, defaultBaseUrl, fetchFn });
  const { connectedKey } = omlx;
  const [proceeded, setProceeded] = useState(false);

  async function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await omlx.connect(omlx.apiKeyInput);
  }

  const serverRunning = omlx.health?.state === "running";
  const authReady = omlx.authStatus === "valid" && connectedKey !== null;
  const loadedModels = omlx.models.filter((m) => m.loaded);
  const hasLoadedModel = loadedModels.length > 0;
  const snapshot = resolveMemorySnapshot(omlx.health, omlx.deviceInfo);
  const loadedMemoryBytes = loadedModels.reduce((sum, m) => sum + m.memoryBytes, 0);
  // Switching unloads other loaded models first, so their RAM is available for the next model.
  const switchSnapshot = withReclaimedMemory(snapshot, loadedMemoryBytes);

  const classifiedInstalled = omlx.models.map((model) => ({
    model,
    loadability: model.loaded
      ? ("loadable" as const)
      : classifyLoadability(model.sizeBytes, switchSnapshot),
  }));
  const loadableModels = classifiedInstalled.filter(
    (entry) =>
      entry.model.loaded || entry.loadability === "loadable" || entry.loadability === "unknown",
  );
  const needsFreeRamModels = classifiedInstalled.filter(
    (entry) => !entry.model.loaded && entry.loadability === "needs-free-ram",
  );
  const unavailableModels = classifiedInstalled.filter(
    (entry) => !entry.model.loaded && entry.loadability === "unavailable",
  );

  if (proceeded && hasLoadedModel) {
    return (
      <section className="space-y-6 rounded-lg border bg-card p-6 text-card-foreground">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-5 text-foreground" />
            <h1 className="text-2xl font-semibold tracking-tight">Ready to go</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            oMLX is running with {loadedModels.map((m) => m.displayName).join(", ")} loaded.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to="/admin">Open Admin Console</Link>
          </Button>
          <Button variant="outline" onClick={() => setProceeded(false)}>
            Back to setup
          </Button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">Set up oMLX</h1>
          <p className="text-muted-foreground">
            Verify your server, connect your admin API key, and load a model to continue.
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

      {/* Step 1: oMLX server */}
      <section className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StepIndicator done={serverRunning} active={!serverRunning} />
            <Server className="size-4 text-muted-foreground" />
            <h2 className="text-base font-semibold">1. Start oMLX</h2>
          </div>
          <StatusBadge tone={healthTone(omlx.health)}>{healthLabel(omlx.health)}</StatusBadge>
        </div>
        {!serverRunning && (
          <p className="text-sm text-muted-foreground">
            {omlx.health?.error ??
              "Start your oMLX server and verify the URL below, then click Refresh."}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1 space-y-1">
            <label htmlFor="setup-base-url" className="text-xs font-medium text-muted-foreground">
              Server URL
            </label>
            <input
              id="setup-base-url"
              type="url"
              value={omlx.baseUrl}
              onChange={(e) => omlx.setBaseUrl(e.target.value)}
              placeholder={DEFAULT_OMLX_BASE_URL}
              className={INPUT_CLASS}
            />
          </div>
          {snapshot.availableBytes !== null && snapshot.maxPossibleBytes !== null && (
            <p className="pb-2 text-xs text-muted-foreground">
              {formatBytes(snapshot.availableBytes)} RAM free now ·{" "}
              {formatBytes(snapshot.maxPossibleBytes)} max usable RAM
              {omlx.deviceInfo?.chipName ? ` (${omlx.deviceInfo.chipName})` : ""}
            </p>
          )}
        </div>
      </section>

      {/* Step 2: API key */}
      <section className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StepIndicator done={authReady} active={serverRunning && !authReady} />
            <KeyRound className="size-4 text-muted-foreground" />
            <h2 className="text-base font-semibold">2. Connect Admin API Key</h2>
          </div>
          <StatusBadge tone={authTone(omlx.authStatus)}>
            {setupAuthLabel(omlx.authStatus)}
          </StatusBadge>
        </div>
        <form onSubmit={(e) => void handleConnect(e)} className="flex flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1 space-y-1">
            <label htmlFor="setup-api-key" className="text-xs font-medium text-muted-foreground">
              Admin API Key (kept in memory for this session)
            </label>
            <input
              id="setup-api-key"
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
        {omlx.authError && <p className="text-xs text-destructive">{omlx.authError}</p>}
      </section>

      <ActionBanners error={omlx.actionError} notice={omlx.actionNotice} />

      {/* Step 3: Load or download a model */}
      <section className="space-y-4 rounded-lg border bg-card p-4 text-card-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StepIndicator done={hasLoadedModel} active={authReady && !hasLoadedModel} />
            <h2 className="text-base font-semibold">3. Load a Model</h2>
          </div>
          <StatusBadge tone={hasLoadedModel ? "ok" : "muted"}>
            {hasLoadedModel
              ? `${loadedModels.length} running`
              : authReady
                ? "None loaded"
                : "Waiting"}
          </StatusBadge>
        </div>

        {!authReady ? (
          <p className="text-sm text-muted-foreground">
            Connect your admin API key to inspect downloaded models and memory availability.
          </p>
        ) : (
          <div className="space-y-5">
            {omlx.models.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No models are downloaded yet. Download one of the recommended vision models below.
              </p>
            )}

            {loadableModels.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Available to load</h3>
                <ul className="divide-y rounded-md border">
                  {loadableModels.map(({ model, loadability }) => {
                    const isBusy = omlx.busyModelId === model.id;
                    const badge = model.loaded
                      ? { text: "Loaded", tone: "ok" as const }
                      : loadabilityBadge(loadability);
                    return (
                      <li
                        key={model.id}
                        className="flex flex-wrap items-center justify-between gap-3 p-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">
                              {model.displayName}
                            </span>
                            <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {model.type.toUpperCase()} ·{" "}
                            {model.loaded && model.memoryBytes > 0
                              ? `${formatBytes(model.memoryBytes)} in memory`
                              : `${formatBytes(model.sizeBytes)} required`}
                          </p>
                        </div>
                        {model.loaded ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={omlx.busyModelId !== null}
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
                            onClick={() =>
                              void omlx.performModelAction(connectedKey, model, "load")
                            }
                            aria-label={`Load ${model.id}`}
                          >
                            {isBusy && <Loader2 className="animate-spin" />}
                            Load
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {needsFreeRamModels.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Needs free RAM</h3>
                <p className="text-xs text-muted-foreground">
                  These models exceed currently available RAM, but may load if you close other apps
                  to free system memory.
                </p>
                <ul className="divide-y rounded-md border">
                  {needsFreeRamModels.map(({ model }) => (
                    <li
                      key={model.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{model.displayName}</span>
                          <StatusBadge tone="warn">Needs free RAM</StatusBadge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {model.type.toUpperCase()} · {formatBytes(model.sizeBytes)} RAM required
                        </p>
                      </div>
                      <Button size="sm" variant="outline" disabled>
                        Needs free RAM
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {unavailableModels.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Unavailable on this machine</h3>
                <ul className="divide-y rounded-md border opacity-75">
                  {unavailableModels.map(({ model }) => (
                    <li
                      key={model.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{model.displayName}</span>
                          <StatusBadge tone="error">Unavailable</StatusBadge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {model.type.toUpperCase()} · {formatBytes(model.sizeBytes)} RAM exceeds
                          machine capacity
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Recommended vision models */}
            <div className="space-y-2">
              <h3 className="text-sm font-medium">
                {omlx.models.length === 0
                  ? "Recommended vision models"
                  : "Download more vision models"}
              </h3>
              <ul className="grid gap-3 sm:grid-cols-2">
                {RECOMMENDED_MODELS.map((rec) => {
                  const loadability = classifyLoadability(rec.estimatedMemoryBytes, switchSnapshot);
                  const badge = loadabilityBadge(loadability);
                  const installed = isModelInstalled(rec, omlx.models);
                  const activeTask = omlx.activeTaskByRepo.get(rec.repoId.toLowerCase());
                  const isBusy =
                    omlx.busyRepoId === rec.repoId ||
                    (activeTask !== undefined && omlx.busyTaskId === activeTask.taskId);
                  return (
                    <li
                      key={rec.repoId}
                      className="flex flex-col justify-between gap-3 rounded-md border bg-background p-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium">{rec.name}</span>
                          <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
                          {installed && <StatusBadge tone="ok">Installed</StatusBadge>}
                        </div>
                        <p className="text-xs text-muted-foreground">{rec.description}</p>
                        <p className="text-xs text-muted-foreground">
                          ~{formatBytes(rec.estimatedMemoryBytes)} RAM · ~
                          {formatBytes(rec.diskSizeBytes)} download
                        </p>
                      </div>
                      {activeTask ? (
                        <div className="space-y-2">
                          <div className="space-y-1">
                            <ProgressBar
                              value={activeTask.progress}
                              label={`Download progress for ${rec.name}`}
                            />
                            <p className="text-xs text-muted-foreground">
                              {activeTask.progress.toFixed(1)}% ·{" "}
                              {formatBytes(activeTask.downloadedBytes)} /{" "}
                              {formatBytes(activeTask.totalBytes)}
                              {activeTask.speedBps > 0
                                ? ` · ${formatBytes(activeTask.speedBps)}/s`
                                : ""}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() =>
                              void omlx.performTaskAction(
                                connectedKey,
                                activeTask.taskId,
                                "cancel",
                                "Download cancelled.",
                              )
                            }
                            aria-label={`Cancel ${rec.name}`}
                          >
                            {isBusy ? <Loader2 className="animate-spin" /> : <X />}
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant={loadability === "unavailable" ? "outline" : "default"}
                          disabled={isBusy || installed || loadability === "unavailable"}
                          onClick={() => void omlx.startDownload(connectedKey, rec.repoId)}
                          aria-label={`Download ${rec.name}`}
                        >
                          {isBusy ? <Loader2 className="animate-spin" /> : <Download />}
                          {installed
                            ? "Installed"
                            : loadability === "unavailable"
                              ? "Unavailable"
                              : "Download"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* Continue footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <p className="text-sm text-muted-foreground">
          {hasLoadedModel
            ? `Running: ${loadedModels.map((m) => m.displayName).join(", ")}`
            : "Load at least one model to continue."}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/admin">Admin console</Link>
          </Button>
          <Button disabled={!hasLoadedModel} onClick={() => setProceeded(true)}>
            Continue
          </Button>
        </div>
      </div>
    </div>
  );
}
