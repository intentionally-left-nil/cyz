export interface ApiKeyStore {
  get(): string | null;
  set(key: string): void;
  clear(): void;
}

export const OMLX_API_KEY_STORAGE_KEY = "cyz-omlx-api-key";

/**
 * In-memory API key store (default). Prompts for the key on every page load.
 */
export function createMemoryApiKeyStore(initialKey: string | null = null): ApiKeyStore {
  let current = initialKey;
  return {
    get: () => current,
    set: (key: string) => {
      current = key;
    },
    clear: () => {
      current = null;
    },
  };
}

/**
 * localStorage-backed API key store. Ready to swap in for persistent sessions later.
 */
export function createLocalStorageApiKeyStore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage,
): ApiKeyStore {
  return {
    get: () => {
      try {
        return storage.getItem(OMLX_API_KEY_STORAGE_KEY);
      } catch {
        return null;
      }
    },
    set: (key: string) => {
      try {
        storage.setItem(OMLX_API_KEY_STORAGE_KEY, key);
      } catch {
        // Storage can be unavailable (private mode or quota exceeded).
      }
    },
    clear: () => {
      try {
        storage.removeItem(OMLX_API_KEY_STORAGE_KEY);
      } catch {
        // Storage can be unavailable (private mode).
      }
    },
  };
}
