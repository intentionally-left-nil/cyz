import { describe, expect, test } from "@rstest/core";
import { render, screen } from "@testing-library/react";
import { createMemoryApiKeyStore } from "@/lib/omlxKeyStore";
import { OmlxKeyStoreProvider, useOmlxKeyStore } from "./OmlxKeyStoreContext";

function Reader({ label }: { label: string }) {
  const store = useOmlxKeyStore();
  return <span data-testid={label}>{store.get() ?? "empty"}</span>;
}

describe("OmlxKeyStoreContext", () => {
  test("shares a single in-memory store across descendants and respects store prop", () => {
    const { rerender } = render(
      <OmlxKeyStoreProvider>
        <Reader label="a" />
        <Reader label="b" />
      </OmlxKeyStoreProvider>,
    );
    expect(screen.getByTestId("a")).toHaveTextContent("empty");
    expect(screen.getByTestId("b")).toHaveTextContent("empty");

    const injected = createMemoryApiKeyStore("shared-key");
    rerender(
      <OmlxKeyStoreProvider store={injected}>
        <Reader label="a" />
        <Reader label="b" />
      </OmlxKeyStoreProvider>,
    );
    expect(screen.getByTestId("a")).toHaveTextContent("shared-key");
    expect(screen.getByTestId("b")).toHaveTextContent("shared-key");
  });
});
