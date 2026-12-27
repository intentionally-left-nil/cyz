import { createContext, type ReactNode, useContext, useRef } from "react";
import { type ApiKeyStore, createMemoryApiKeyStore } from "@/lib/omlxKeyStore";

const OmlxKeyStoreContext = createContext<ApiKeyStore | null>(null);

export interface OmlxKeyStoreProviderProps {
  store?: ApiKeyStore;
  children: ReactNode;
}

/**
 * Provides a session-scoped API key store shared across routes (Setup and Admin).
 */
export function OmlxKeyStoreProvider({ store, children }: OmlxKeyStoreProviderProps) {
  const defaultStoreRef = useRef<ApiKeyStore | null>(null);
  if (!defaultStoreRef.current) {
    defaultStoreRef.current = createMemoryApiKeyStore();
  }
  return (
    <OmlxKeyStoreContext.Provider value={store ?? defaultStoreRef.current}>
      {children}
    </OmlxKeyStoreContext.Provider>
  );
}

/**
 * Resolves the API key store: explicit override prop wins, then shared context,
 * then a fresh component-local in-memory store (e.g. standalone component tests).
 */
export function useOmlxKeyStore(override?: ApiKeyStore): ApiKeyStore {
  const contextStore = useContext(OmlxKeyStoreContext);
  const fallbackRef = useRef<ApiKeyStore | null>(null);
  if (!fallbackRef.current) {
    fallbackRef.current = createMemoryApiKeyStore();
  }
  return override ?? contextStore ?? fallbackRef.current;
}
