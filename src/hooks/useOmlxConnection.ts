import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOmlxKeyStore } from "@/components/omlx/OmlxKeyStoreContext";
import { type AuthStatus, formatError, isTaskActive } from "@/components/omlx/primitives";
import {
  createOmlxClient,
  DEFAULT_OMLX_BASE_URL,
  type FetchFn,
  loadSingleModel,
  OmlxApiError,
  type OmlxDeviceInfo,
  type OmlxDownloadTask,
  type OmlxHealth,
  type OmlxModel,
} from "@/lib/omlxClient";
import type { ApiKeyStore } from "@/lib/omlxKeyStore";

export interface UseOmlxConnectionOptions {
  apiKeyStore?: ApiKeyStore;
  defaultBaseUrl?: string;
  fetchFn?: FetchFn;
  pollIntervalMs?: number;
}

export type TaskAction = "cancel" | "retry" | "delete";

export function useOmlxConnection({
  apiKeyStore,
  defaultBaseUrl = DEFAULT_OMLX_BASE_URL,
  fetchFn,
  pollIntervalMs = 2000,
}: UseOmlxConnectionOptions = {}) {
  const keyStore = useOmlxKeyStore(apiKeyStore);

  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [apiKeyInput, setApiKeyInput] = useState(() => keyStore.get() ?? "");
  const [connectedKey, setConnectedKey] = useState<string | null>(null);
  const [health, setHealth] = useState<OmlxHealth | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("unverified");
  const [authError, setAuthError] = useState<string | null>(null);
  const [models, setModels] = useState<OmlxModel[]>([]);
  const [tasks, setTasks] = useState<OmlxDownloadTask[]>([]);
  const [deviceInfo, setDeviceInfo] = useState<OmlxDeviceInfo | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [busyRepoId, setBusyRepoId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const [isStartingDownload, setIsStartingDownload] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const authReqIdRef = useRef(0);
  const client = useMemo(() => createOmlxClient({ baseUrl, fetchFn }), [baseUrl, fetchFn]);

  const loadAuthenticatedData = useCallback(
    async (key: string) => {
      const reqId = authReqIdRef.current + 1;
      authReqIdRef.current = reqId;
      setAuthStatus("checking");
      setAuthError(null);
      setActionError(null);

      try {
        const fetchedModels = await client.listModels(key);
        if (authReqIdRef.current !== reqId) return;
        setModels(fetchedModels);
        setConnectedKey(key);
        setAuthStatus("valid");
      } catch (err) {
        if (authReqIdRef.current !== reqId) return;
        setModels([]);
        setTasks([]);
        setDeviceInfo(null);
        setConnectedKey(null);
        if (err instanceof OmlxApiError && err.status === 401) {
          setAuthStatus("invalid");
          setAuthError(err.detail);
        } else {
          setAuthStatus("error");
          setAuthError(formatError(err));
        }
        return;
      }

      const [tasksResult, deviceResult] = await Promise.allSettled([
        client.listHfTasks(key),
        client.getDeviceInfo(key),
      ]);
      if (authReqIdRef.current !== reqId) return;
      setTasks(tasksResult.status === "fulfilled" ? tasksResult.value : []);
      setDeviceInfo(deviceResult.status === "fulfilled" ? deviceResult.value : null);
    },
    [client],
  );

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    setActionError(null);
    const nextHealth = await client.checkHealth();
    setHealth(nextHealth);
    const storedKey = keyStore.get();
    if (storedKey) {
      await loadAuthenticatedData(storedKey);
    }
    setIsRefreshing(false);
  }, [client, keyStore, loadAuthenticatedData]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const nextHealth = await client.checkHealth();
      if (!active) return;
      setHealth(nextHealth);
      const storedKey = keyStore.get();
      if (storedKey) {
        await loadAuthenticatedData(storedKey);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [client, keyStore, loadAuthenticatedData]);

  const activeTaskByRepo = useMemo(() => {
    const map = new Map<string, OmlxDownloadTask>();
    for (const task of tasks) {
      if (isTaskActive(task.status)) {
        map.set(task.repoId.toLowerCase(), task);
      }
    }
    return map;
  }, [tasks]);

  const hasActiveDownloads = activeTaskByRepo.size > 0;

  useEffect(() => {
    if (!connectedKey || !hasActiveDownloads) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const nextTasks = await client.listHfTasks(connectedKey);
          setTasks(nextTasks);
          if (!nextTasks.some((t) => isTaskActive(t.status))) {
            setModels(await client.listModels(connectedKey));
          }
        } catch {
          // Ignore transient polling failures.
        }
      })();
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [client, connectedKey, hasActiveDownloads, pollIntervalMs]);

  const connect = useCallback(
    async (rawKey: string) => {
      const trimmed = rawKey.trim();
      if (!trimmed) {
        setAuthStatus("invalid");
        setAuthError("Enter an admin API key.");
        return;
      }
      keyStore.set(trimmed);
      setActionNotice(null);
      setHealth(await client.checkHealth());
      await loadAuthenticatedData(trimmed);
    },
    [client, keyStore, loadAuthenticatedData],
  );

  const disconnect = useCallback(() => {
    authReqIdRef.current += 1;
    keyStore.clear();
    setApiKeyInput("");
    setConnectedKey(null);
    setAuthStatus("unverified");
    setAuthError(null);
    setModels([]);
    setTasks([]);
    setDeviceInfo(null);
    setActionError(null);
    setActionNotice(null);
  }, [keyStore]);

  const performModelAction = useCallback(
    async (key: string, model: OmlxModel, action: "load" | "unload") => {
      setBusyModelId(model.id);
      setActionError(null);
      setActionNotice(null);
      try {
        const result =
          action === "load"
            ? await loadSingleModel(client, key, model.id, models)
            : await client.unloadModel(key, model.id);
        setActionNotice(result.message);
        const [nextHealth, nextModels] = await Promise.all([
          client.checkHealth(),
          client.listModels(key),
        ]);
        setHealth(nextHealth);
        setModels(nextModels);
      } catch (err) {
        setActionError(formatError(err));
      } finally {
        setBusyModelId(null);
      }
    },
    [client, models],
  );

  const reloadModels = useCallback(
    async (key: string) => {
      setIsReloading(true);
      setActionError(null);
      setActionNotice(null);
      try {
        const count = await client.reloadModels(key);
        setActionNotice(`Rescanned models (${count} found).`);
        const [nextHealth, nextModels] = await Promise.all([
          client.checkHealth(),
          client.listModels(key),
        ]);
        setHealth(nextHealth);
        setModels(nextModels);
      } catch (err) {
        setActionError(formatError(err));
      } finally {
        setIsReloading(false);
      }
    },
    [client],
  );

  const startDownload = useCallback(
    async (key: string, repoId: string, hfToken?: string): Promise<boolean> => {
      setIsStartingDownload(true);
      setBusyRepoId(repoId);
      setActionError(null);
      setActionNotice(null);
      try {
        const task = await client.startHfDownload(key, repoId, hfToken);
        setActionNotice(`Started download for ${task.repoId || repoId}.`);
        setTasks(await client.listHfTasks(key));
        return true;
      } catch (err) {
        setActionError(formatError(err));
        return false;
      } finally {
        setIsStartingDownload(false);
        setBusyRepoId(null);
      }
    },
    [client],
  );

  const performTaskAction = useCallback(
    async (key: string, taskId: string, action: TaskAction, notice?: string) => {
      setBusyTaskId(taskId);
      setActionError(null);
      if (notice) setActionNotice(null);
      try {
        if (action === "cancel") {
          await client.cancelHfTask(key, taskId);
        } else if (action === "retry") {
          await client.retryHfTask(key, taskId);
        } else {
          await client.deleteHfTask(key, taskId);
        }
        if (notice) setActionNotice(notice);
        setTasks(await client.listHfTasks(key));
      } catch (err) {
        setActionError(formatError(err));
      } finally {
        setBusyTaskId(null);
      }
    },
    [client],
  );

  return {
    baseUrl,
    setBaseUrl,
    apiKeyInput,
    setApiKeyInput,
    connectedKey,
    health,
    authStatus,
    authError,
    models,
    tasks,
    deviceInfo,
    activeTaskByRepo,
    busyModelId,
    busyTaskId,
    busyRepoId,
    isRefreshing,
    isReloading,
    isStartingDownload,
    actionError,
    actionNotice,
    refresh,
    connect,
    disconnect,
    performModelAction,
    reloadModels,
    startDownload,
    performTaskAction,
  };
}
