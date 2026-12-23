# Mock oMLX Server

Zero-dependency Node.js mock server for developing `cyz.info/captions` against the oMLX Admin API and inference routes without needing a Mac running oMLX.

## Start

```sh
pnpm run mock:omlx
```

Options (flags or env vars):

- `--port=8000` / `PORT=8000`
- `--host=127.0.0.1` / `HOST=127.0.0.1`
- `--no-auth` / `MOCK_OMLX_NO_AUTH=1`
- `--delay=250` / `MOCK_OMLX_DELAY_MS=250`

## Auth Keys

- Main admin key: `mock-admin-key` (full access to `/admin/api/*` and `/v1/*`)
- Sub key: `mock-sub-key` (access to `/v1/*`, `POST /admin/api/models/{model_id}/load`, and `POST /admin/api/models/{model_id}/import-mtplx`; returns `401` on all other admin routes)
- Session cookie: `POST /admin/api/login` with `{"api_key": "mock-admin-key", "remember": false}` sets `omlx_admin_session`.

## Triggering Error & Edge Scenarios

You can trigger any scenario via:

1. **Query param**: `?mock_scenario=<name>` (alias: `?mock=<name>`)
2. **Header**: `X-oMLX-Mock-Scenario: <name>`
3. **API key**: pass one of the `mock-error-*` keys as `Authorization: Bearer <key>`
4. **Latency override**: `?mock_delay=<ms>`

| API Key                 | Scenario                  | Behavior                                              |
| ----------------------- | ------------------------- | ----------------------------------------------------- |
| `mock-admin-key`        | `ok`                      | Happy path (admin + inference)                        |
| `mock-sub-key`          | `ok`                      | Happy path (inference + load/import-mtplx only)       |
| `mock-no-auth`          | `no_auth`                 | Skips authentication                                  |
| `mock-slow`             | `slow`                    | Adds 1500 ms delay                                    |
| `mock-error-401`        | `unauthorized`            | `401` Invalid API key                                 |
| `mock-error-429`        | `rate_limited`            | `429` Rate limit / lockout (`Retry-After: 5`)         |
| `mock-error-500`        | `server_error`            | `500` Internal server error                           |
| `mock-error-503`        | `queue_full`              | `503` Scheduler waiting queue full (`Retry-After: 1`) |
| `mock-error-507`        | `insufficient_memory`     | `507` Insufficient memory / model too large           |
| `mock-error-memory`     | `prefill_memory_exceeded` | `400` structured oMLX memory guard rejection          |
| `mock-error-metal`      | `metal_unavailable`       | `503` Metal shader compiler unreachable               |
| `mock-error-abort`      | `aborted`                 | `409` Request aborted                                 |
| `mock-error-stream`     | `stream_error`            | `200` SSE emits partial tokens then error payload     |
| `mock-error-empty`      | `empty`                   | `200` empty list / empty reply                        |
| `mock-error-bad-image`  | `invalid_image`           | `400` corrupted or unsupported image                  |
| `mock-error-too-large`  | `payload_too_large`       | `413` payload exceeds 32 MB                           |
| `mock-error-not-loaded` | `not_loaded`              | `400` model not loaded                                |
| `mock-error-not-found`  | `not_found`               | `404` model not found                                 |
| `mock-error-loading`    | `loading`                 | `503` loading on `/health`, `409` on load/unload      |

Additional query/header-only scenarios: `prefill_memory_aborted`, `model_busy`, `validation_error`, `unsupported_media`, `unloading`, `queued`, `no_key_configured`, `not_supervised`.

Inspect all scenarios at runtime via `GET /__mock/scenarios`, or reset in-memory state via `POST /__mock/reset`.

## Covered Routes

- **Health & status**: `GET /health`, `GET /api/status`, `GET /openapi.json`
- **Admin API**: auth/login/logout/sub-keys, server-info, global-settings (+ defaults/restart), stats, activity, usage, logs, device-info, cache clear, models (list, load, unload, abort, reload, settings, reset, optimal, recipe, lora-adapters, profiles), profile-templates, `hf/*`, `ms/*`, `upload/*`, `oq/*`, `bench/*` (throughput, context, accuracy, ane-tune)
- **Inference API**: `GET /v1/models`, `GET /v1/models/status`, `GET /v1/models/{id}`, `POST /v1/models/{id}/load|unload`, `POST /v1/chat/completions` (text, `image_url`, and `multipart/form-data` image upload, SSE streaming), `POST /v1/completions`, `POST /v1/messages` (+ `count_tokens`), `POST /v1/responses` (+ GET/DELETE), `POST /v1/uploads`, `POST /v1/files`, `/tokenize`, `/detokenize`

`X-oMLX-Request-ID`, `X-oMLX-Cache`, and `X-oMLX-Cache-Store` headers are honored and echoed (`X-oMLX-Mock-Cache-Mode`).
