import { describe, expect, test } from "@rstest/core";
import {
  createLocalStorageApiKeyStore,
  createMemoryApiKeyStore,
  OMLX_API_KEY_STORAGE_KEY,
} from "./omlxKeyStore";

function makeMemoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("createMemoryApiKeyStore", () => {
  test("stores and clears keys in memory", () => {
    const store = createMemoryApiKeyStore();
    expect(store.get()).toBeNull();
    store.set("secret-key");
    expect(store.get()).toBe("secret-key");
    store.clear();
    expect(store.get()).toBeNull();
  });

  test("accepts an initial key", () => {
    const store = createMemoryApiKeyStore("init-key");
    expect(store.get()).toBe("init-key");
  });
});

describe("createLocalStorageApiKeyStore", () => {
  test("reads, writes, and clears the configured storage key", () => {
    const storage = makeMemoryStorage();
    const store = createLocalStorageApiKeyStore(storage);
    expect(store.get()).toBeNull();
    store.set("persisted-key");
    expect(storage.getItem(OMLX_API_KEY_STORAGE_KEY)).toBe("persisted-key");
    expect(store.get()).toBe("persisted-key");
    store.clear();
    expect(store.get()).toBeNull();
  });

  test("defaults to window localStorage", () => {
    localStorage.removeItem(OMLX_API_KEY_STORAGE_KEY);
    const store = createLocalStorageApiKeyStore();
    store.set("default-ls-key");
    expect(store.get()).toBe("default-ls-key");
    store.clear();
    expect(store.get()).toBeNull();
  });

  test("handles throwing storage gracefully", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const store = createLocalStorageApiKeyStore(broken);
    expect(store.get()).toBeNull();
    expect(() => store.set("x")).not.toThrow();
    expect(() => store.clear()).not.toThrow();
  });
});
