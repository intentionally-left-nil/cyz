import { describe, expect, test } from "@rstest/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { FetchFn } from "@/lib/omlxClient";
import { createMemoryApiKeyStore } from "@/lib/omlxKeyStore";
import { Setup, type SetupProps } from "./Setup";

const GB = 1024 ** 3;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderSetup(props: SetupProps) {
  return render(
    <MemoryRouter>
      <Setup {...props} />
    </MemoryRouter>,
  );
}

function makeMockFetch(overrides?: {
  health?: () => Promise<Response>;
  models?: () => Promise<Response>;
  tasks?: () => Promise<Response>;
  deviceInfo?: () => Promise<Response>;
  load?: () => Promise<Response>;
  unload?: () => Promise<Response>;
  download?: () => Promise<Response>;
  cancelTask?: () => Promise<Response>;
}): FetchFn {
  return async (input, init) => {
    const url = String(input);
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;

    if (url.endsWith("/health")) {
      return overrides?.health
        ? overrides.health()
        : jsonResponse({
            status: "healthy",
            default_model: "fit-model",
            engine_pool: {
              model_count: 3,
              loaded_count: 0,
              final_ceiling: 12 * GB,
              current_model_memory: 2 * GB,
            },
          });
    }
    if (url.endsWith("/admin/api/models")) {
      if (auth !== "Bearer good-key") {
        return jsonResponse({ detail: "Invalid API key" }, 401);
      }
      return overrides?.models
        ? overrides.models()
        : jsonResponse({
            models: [
              {
                id: "fit-model",
                display_name: "Fit Model",
                loaded: false,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 5 * GB,
                actual_size: 0,
              },
              {
                id: "tight-model",
                display_name: "Tight Model",
                loaded: false,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 14 * GB,
                actual_size: 0,
              },
              {
                id: "huge-model",
                display_name: "Huge Model",
                loaded: false,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 80 * GB,
                actual_size: 0,
              },
            ],
          });
    }
    if (url.endsWith("/admin/api/hf/tasks")) {
      return overrides?.tasks ? overrides.tasks() : jsonResponse({ tasks: [] });
    }
    if (url.endsWith("/admin/api/device-info")) {
      return overrides?.deviceInfo
        ? overrides.deviceInfo()
        : jsonResponse({ chip_name: "Apple M4", memory_gb: 24 });
    }
    if (url.endsWith("/load")) {
      return overrides?.load
        ? overrides.load()
        : jsonResponse({ status: "ok", message: "Loaded fit-model" });
    }
    if (url.endsWith("/unload")) {
      return overrides?.unload
        ? overrides.unload()
        : jsonResponse({ status: "ok", message: "Unloaded fit-model" });
    }
    if (url.endsWith("/admin/api/hf/download")) {
      return overrides?.download
        ? overrides.download()
        : jsonResponse({ task: { task_id: "t1", status: "queued" } });
    }
    if (url.includes("/admin/api/hf/cancel/")) {
      return overrides?.cancelTask ? overrides.cancelTask() : jsonResponse({ success: true });
    }
    return jsonResponse({ detail: "Not found" }, 404);
  };
}

describe("Setup screen", () => {
  test("checks server state, handles loading/unreachable, and updates URL", async () => {
    let resolveHealth!: (res: Response) => void;
    const pendingHealth = new Promise<Response>((resolve) => {
      resolveHealth = resolve;
    });
    const first = renderSetup({ fetchFn: makeMockFetch({ health: () => pendingHealth }) });
    first.unmount();
    resolveHealth(jsonResponse({ status: "healthy" }));

    const { unmount } = renderSetup({
      fetchFn: makeMockFetch({ health: async () => jsonResponse({ status: "loading" }, 503) }),
    });
    await waitFor(() => expect(screen.getByText("Starting up")).toBeInTheDocument());
    unmount();

    renderSetup({
      fetchFn: makeMockFetch({
        health: async () => {
          throw new Error("Offline");
        },
      }),
    });
    await waitFor(() => expect(screen.getByText("Unreachable")).toBeInTheDocument());
    expect(screen.getByText("Offline")).toBeInTheDocument();

    const urlInput = screen.getByLabelText("Server URL");
    await userEvent.clear(urlInput);
    await userEvent.type(urlInput, "http://localhost:9000");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  });

  test("validates API key errors (empty, invalid, non-401)", async () => {
    const { unmount } = renderSetup({ fetchFn: makeMockFetch() });
    await waitFor(() => expect(screen.getByText("Running")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(screen.getByText("Enter an admin API key.")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Admin API Key/), "bad-key");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(screen.getByText("Invalid key")).toBeInTheDocument());
    unmount();

    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: async () => jsonResponse({ detail: "Boom" }, 500),
      }),
    });
    await waitFor(() => expect(screen.getByText("Error")).toBeInTheDocument());
    expect(screen.getByText("Boom")).toBeInTheDocument();
  });

  test("classifies models into loadable, needs-free-space, and unavailable buckets", async () => {
    let isLoaded = false;
    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: async () =>
          jsonResponse({
            models: [
              {
                id: "fit-model",
                display_name: "Fit Model",
                loaded: isLoaded,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 5 * GB,
                actual_size: isLoaded ? 5 * GB : 0,
              },
              {
                id: "tight-model",
                display_name: "Tight Model",
                loaded: false,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 14 * GB,
                actual_size: 0,
              },
              {
                id: "huge-model",
                display_name: "Huge Model",
                loaded: false,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 80 * GB,
                actual_size: 0,
              },
            ],
          }),
        load: async () => {
          isLoaded = true;
          return jsonResponse({ status: "ok", message: "Loaded fit-model" });
        },
        unload: async () => {
          isLoaded = false;
          return jsonResponse({ status: "ok", message: "Unloaded fit-model" });
        },
      }),
    });

    await waitFor(() => expect(screen.getByText("Available to load")).toBeInTheDocument());
    expect(screen.getByText("Fit Model")).toBeInTheDocument();
    expect(screen.getByText("Tight Model")).toBeInTheDocument();
    expect(screen.getByText("Huge Model")).toBeInTheDocument();
    expect(screen.getByText("Unavailable on this machine")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();

    // Load a model, unlock Continue, then proceed and return
    await userEvent.click(screen.getByRole("button", { name: "Load fit-model" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Ready to go" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to setup" }));

    // Unload model
    await userEvent.click(screen.getByRole("button", { name: "Unload fit-model" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled());
  });

  test("handles empty models, recommended downloads, verifying state, and errors", async () => {
    let resolveModels!: (res: Response) => void;
    const pendingModels = new Promise<Response>((resolve) => {
      resolveModels = resolve;
    });

    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: () => pendingModels,
        tasks: async () => jsonResponse({ detail: "No downloader" }, 503),
        deviceInfo: async () => jsonResponse({ detail: "No device" }, 503),
        health: async () => jsonResponse({ status: "healthy" }),
      }),
    });

    await waitFor(() => expect(screen.getByText("Verifying...")).toBeInTheDocument());
    resolveModels(jsonResponse({ models: [] }));
    await waitFor(() =>
      expect(screen.getByText(/No models are downloaded yet/)).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "Download Gemma 4 E4B" }));
    await waitFor(() =>
      expect(
        screen.getByText("Started download for mlx-community/gemma-4-e4b-it-4bit."),
      ).toBeInTheDocument(),
    );
  });

  test("shows installed/downloading progress, cancel button, handles action errors, and refreshes", async () => {
    let cancelled = false;
    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: async () =>
          jsonResponse({
            models: [
              {
                id: "gemma-4-e4b-it-4bit",
                display_name: "Gemma 4 E4B",
                loaded: false,
                is_loading: false,
                model_type: "vlm",
                estimated_size: 5 * GB,
                actual_size: 0,
              },
            ],
          }),
        tasks: async () =>
          jsonResponse({
            tasks: cancelled
              ? []
              : [
                  {
                    task_id: "t-dl",
                    repo_id: "mlx-community/gemma-4-12B-it-OptiQ-4bit",
                    status: "downloading",
                    progress: 30,
                    downloaded_size: 1.5 * GB,
                    total_size: 5 * GB,
                    speed_bps: 50 * 1024 * 1024,
                  },
                  {
                    task_id: "t-queued",
                    repo_id: "mlx-community/Inkling-2-Mini-oQ4e-mtp",
                    status: "queued",
                    progress: 0,
                    downloaded_size: 0,
                    total_size: 16 * GB,
                    speed_bps: 0,
                  },
                ],
          }),
        load: async () => jsonResponse({ detail: "Insufficient memory" }, 507),
        cancelTask: async () => {
          cancelled = true;
          return jsonResponse({ success: true });
        },
        download: async () => {
          throw "download exploded";
        },
      }),
    });

    await waitFor(() => expect(screen.getByText("Connected")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Download Gemma 4 E4B" })).toBeDisabled();
    expect(screen.getByText("30.0% · 1.5 GB / 5.0 GB · 50.0 MB/s")).toBeInTheDocument();
    expect(screen.getByText("0.0% · 0 B / 16.0 GB")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel Gemma 4 12B (OptiQ 4-bit)" }));
    await waitFor(() => expect(screen.getByText("Download cancelled.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Load gemma-4-e4b-it-4bit" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Insufficient memory"));

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText("Connected")).toBeInTheDocument());
  });

  test("shows error when cancelling a download fails", async () => {
    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: async () => jsonResponse({ models: [] }),
        tasks: async () =>
          jsonResponse({
            tasks: [
              {
                task_id: "t-dl",
                repo_id: "mlx-community/gemma-4-12B-it-OptiQ-4bit",
                status: "downloading",
                progress: 10,
                downloaded_size: 100,
                total_size: 1000,
                speed_bps: 10,
              },
            ],
          }),
        cancelTask: async () => jsonResponse({ detail: "Task not found" }, 404),
      }),
    });
    await waitFor(() => expect(screen.getByText("Connected")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Cancel Gemma 4 12B (OptiQ 4-bit)" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Task not found"));
  });

  test("polls active downloads until completion and tolerates transient errors", async () => {
    let pollCount = 0;
    const realSetInterval = window.setInterval;
    const callbacks: Array<() => void> = [];
    window.setInterval = ((fn: () => void, delay?: number) => {
      if (delay === 2000) callbacks.push(fn);
      return 123 as unknown as ReturnType<typeof window.setInterval>;
    }) as typeof window.setInterval;
    const realClearInterval = window.clearInterval;
    window.clearInterval = (() => {}) as typeof window.clearInterval;

    try {
      renderSetup({
        apiKeyStore: createMemoryApiKeyStore("good-key"),
        fetchFn: makeMockFetch({
          models: async () => jsonResponse({ models: [] }),
          tasks: async () => {
            pollCount += 1;
            if (pollCount === 2) throw new Error("transient network blip");
            if (pollCount >= 4) {
              return jsonResponse({
                tasks: [
                  {
                    task_id: "t-dl",
                    repo_id: "mlx-community/gemma-4-12B-it-OptiQ-4bit",
                    status: "completed",
                    progress: 100,
                    downloaded_size: 1000,
                    total_size: 1000,
                    speed_bps: 0,
                  },
                ],
              });
            }
            return jsonResponse({
              tasks: [
                {
                  task_id: "t-dl",
                  repo_id: "mlx-community/gemma-4-12B-it-OptiQ-4bit",
                  status: "downloading",
                  progress: pollCount === 3 ? 75 : 50,
                  downloaded_size: pollCount === 3 ? 750 : 500,
                  total_size: 1000,
                  speed_bps: 100,
                },
              ],
            });
          },
        }),
      });

      await waitFor(() =>
        expect(screen.getByText("50.0% · 500 B / 1000 B · 100 B/s")).toBeInTheDocument(),
      );
      expect(callbacks.length).toBeGreaterThan(0);
      // First tick: transient error (ignored)
      callbacks[0]?.();
      await waitFor(() => expect(pollCount).toBe(2));
      // Second tick: still downloading (updates progress)
      callbacks[0]?.();
      await waitFor(() =>
        expect(screen.getByText("75.0% · 750 B / 1000 B · 100 B/s")).toBeInTheDocument(),
      );
      // Third tick: completed (refreshes models)
      callbacks[0]?.();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Download Gemma 4 12B (OptiQ 4-bit)" }),
        ).toBeInTheDocument(),
      );
    } finally {
      window.setInterval = realSetInterval;
      window.clearInterval = realClearInterval;
    }
  });

  test("shows fallback error text when non-Error is thrown during download", async () => {
    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: async () => jsonResponse({ models: [] }),
        download: async () => {
          throw "boom";
        },
      }),
    });
    await waitFor(() => expect(screen.getByText("Connected")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Download Gemma 4 E4B" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Unexpected error"));
  });

  test("shows downloaded repo id when server returns task repo_id", async () => {
    renderSetup({
      apiKeyStore: createMemoryApiKeyStore("good-key"),
      fetchFn: makeMockFetch({
        models: async () => jsonResponse({ models: [] }),
        download: async () =>
          jsonResponse({ task: { task_id: "t2", repo_id: "org/echoed", status: "queued" } }),
      }),
    });
    await waitFor(() => expect(screen.getByText("Connected")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Download Gemma 4 E4B" }));
    await waitFor(() =>
      expect(screen.getByText("Started download for org/echoed.")).toBeInTheDocument(),
    );
  });
});
