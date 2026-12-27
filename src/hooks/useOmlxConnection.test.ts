import { describe, expect, test } from "@rstest/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createMemoryApiKeyStore } from "@/lib/omlxKeyStore";
import { useOmlxConnection } from "./useOmlxConnection";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("useOmlxConnection", () => {
  test("works with default options", async () => {
    const { result, unmount } = renderHook(() => useOmlxConnection());
    expect(result.current.baseUrl).toBe("http://127.0.0.1:8000");
    unmount();
  });

  test("ignores stale authenticated responses when a newer request or disconnect happens", async () => {
    let modelsCalls = 0;
    const resolvers: Array<(res: Response) => void> = [];
    const rejecters: Array<(err: unknown) => void> = [];
    const tasksResolvers: Array<(res: Response) => void> = [];

    const fetchFn = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return jsonResponse({ status: "healthy" });
      }
      if (url.endsWith("/admin/api/models")) {
        modelsCalls += 1;
        return new Promise<Response>((resolve, reject) => {
          resolvers.push(resolve);
          rejecters.push(reject);
        });
      }
      if (url.endsWith("/admin/api/hf/tasks")) {
        return new Promise<Response>((resolve) => {
          tasksResolvers.push(resolve);
        });
      }
      return jsonResponse({ chip_name: "Apple M4", memory_gb: 32 });
    };

    const store = createMemoryApiKeyStore("key-1");
    const { result } = renderHook(() => useOmlxConnection({ apiKeyStore: store, fetchFn }));

    await waitFor(() => expect(modelsCalls).toBe(1));

    // Trigger a second connect while the first listModels is still pending.
    let secondConnect!: Promise<void>;
    act(() => {
      secondConnect = result.current.connect("key-2");
    });
    await waitFor(() => expect(modelsCalls).toBe(2));

    // Resolve the stale first request; it should be ignored.
    await act(async () => {
      resolvers[0]?.(
        jsonResponse({
          models: [{ id: "stale", display_name: "Stale", loaded: false }],
        }),
      );
      await Promise.resolve();
    });
    expect(result.current.models).toEqual([]);

    // Resolve the second request cleanly.
    await act(async () => {
      resolvers[1]?.(
        jsonResponse({
          models: [{ id: "fresh", display_name: "Fresh", loaded: false }],
        }),
      );
      await waitFor(() => expect(tasksResolvers.length).toBe(1));
      tasksResolvers[0]?.(jsonResponse({ tasks: [] }));
      await secondConnect;
    });
    expect(result.current.models.map((m) => m.id)).toEqual(["fresh"]);

    // Trigger a third connect and disconnect before its secondary fetches / catch settle.
    let thirdConnect!: Promise<void>;
    act(() => {
      thirdConnect = result.current.connect("key-3");
    });
    await waitFor(() => expect(modelsCalls).toBe(3));
    act(() => {
      result.current.disconnect();
    });
    await act(async () => {
      rejecters[2]?.(new Error("late failure"));
      await thirdConnect;
    });
    expect(result.current.authStatus).toBe("unverified");

    // Trigger a fourth connect, resolve models, then disconnect before tasks resolve.
    let fourthConnect!: Promise<void>;
    act(() => {
      fourthConnect = result.current.connect("key-4");
    });
    await waitFor(() => expect(modelsCalls).toBe(4));
    await act(async () => {
      resolvers[3]?.(jsonResponse({ models: [] }));
      await waitFor(() => expect(tasksResolvers.length).toBe(2));
      result.current.disconnect();
      tasksResolvers[1]?.(
        jsonResponse({
          tasks: [{ task_id: "stale-task", repo_id: "org/stale", status: "queued" }],
        }),
      );
      await fourthConnect;
    });
    expect(result.current.tasks).toEqual([]);
  });
});
