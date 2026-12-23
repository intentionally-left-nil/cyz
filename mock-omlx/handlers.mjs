import { randomUUID } from "node:crypto";
import {
  createInitialState,
  DEFAULT_DEVICE_INFO,
  DEFAULT_GLOBAL_SETTINGS,
  KEY_SCENARIOS,
  MAIN_API_KEY,
  SAMPLE_HF_REPOS,
  SCENARIO_DOCS,
  SESSION_COOKIE_NAME,
  SUB_API_KEY,
} from "./fixtures.mjs";

const nowSeconds = () => Math.floor(Date.now() / 1000);
const newRequestId = () => `req_${randomUUID().slice(0, 12)}`;

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getBearerToken(req) {
  const auth = req.headers.authorization;
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : null;
}

function resolveScenario(req, url, token, defaultScenario) {
  const queryScenario = url.searchParams.get("mock_scenario") ?? url.searchParams.get("mock");
  if (queryScenario) return queryScenario.trim().toLowerCase();

  const headerScenario = req.headers["x-omlx-mock-scenario"];
  if (typeof headerScenario === "string" && headerScenario.trim()) {
    return headerScenario.trim().toLowerCase();
  }

  if (token && KEY_SCENARIOS[token]) {
    return KEY_SCENARIOS[token];
  }

  return defaultScenario || "ok";
}

function resolveDelayMs(url, scenario, defaultDelayMs) {
  const q = url.searchParams.get("mock_delay");
  if (q !== null) {
    const parsed = Number.parseInt(q, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  if (scenario === "slow") return Math.max(defaultDelayMs, 1500);
  return defaultDelayMs;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAnthropicRoute(pathname) {
  return pathname.startsWith("/v1/messages");
}

function isApiRoute(pathname) {
  return pathname.startsWith("/v1/") || pathname === "/tokenize" || pathname === "/detokenize";
}

function errorBodyFor(pathname, detail, statusCode, { code = null, param = null, extra } = {}) {
  if (isAnthropicRoute(pathname)) {
    const type =
      statusCode === 401
        ? "authentication_error"
        : statusCode === 404
          ? "not_found_error"
          : statusCode === 429
            ? "rate_limit_error"
            : statusCode >= 500
              ? "api_error"
              : "invalid_request_error";
    return {
      type: "error",
      error: { type, message: detail, ...extra },
    };
  }
  if (isApiRoute(pathname)) {
    const type =
      statusCode === 401
        ? "authentication_error"
        : statusCode === 404
          ? "invalid_request_error"
          : statusCode === 429
            ? "rate_limit_error"
            : statusCode >= 500
              ? "server_error"
              : "invalid_request_error";
    return {
      error: {
        message: detail,
        type,
        param,
        code,
        ...extra,
      },
    };
  }
  return { detail, ...extra };
}

function sendJson(res, statusCode, payload, headers = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function sendSseStart(res, headers = {}) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    ...headers,
  });
}

function writeSse(res, data, eventName = null) {
  if (eventName) {
    res.write(`event: ${eventName}\n`);
  }
  res.write(`data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`);
}

function sendError(res, pathname, statusCode, detail, options = {}) {
  const { headers = {}, code = null, param = null, extra } = options;
  sendJson(
    res,
    statusCode,
    errorBodyFor(pathname, detail, statusCode, { code, param, extra }),
    headers,
  );
}

function sendScenarioError(res, pathname, scenario) {
  switch (scenario) {
    case "unauthorized":
      sendError(res, pathname, 401, "Invalid API key");
      return true;
    case "rate_limited":
      sendError(res, pathname, 429, "Too many requests. Please retry after cooldown.", {
        headers: { "Retry-After": "5" },
        code: "rate_limit_exceeded",
      });
      return true;
    case "server_error":
      sendError(res, pathname, 500, "Internal server error");
      return true;
    case "queue_full":
      sendError(res, pathname, 503, "Scheduler waiting queue full (64/64). Try again shortly.", {
        headers: { "Retry-After": "1" },
      });
      return true;
    case "metal_unavailable":
      sendError(
        res,
        pathname,
        503,
        "Apple's Metal shader compiler service is unreachable; restart the oMLX server, and restart the Mac if it recurs.",
      );
      return true;
    case "insufficient_memory":
      sendError(
        res,
        pathname,
        507,
        "Insufficient unified memory to load model (requires 24.5 GB, 11.2 GB available).",
      );
      return true;
    case "prefill_memory_exceeded": {
      const detail =
        "oMLX prefill memory guard rejected this prompt: estimated peak 18.4 GB exceeds limit 14.0 GB. To continue, set Memory Guard to aggressive, raise the custom memory guard ceiling, free system memory, or compact/reduce context.";
      if (isApiRoute(pathname)) {
        sendJson(res, 400, {
          type: "error",
          error: {
            message: detail,
            type: "invalid_request_error",
            param: null,
            code: "prefill_memory_exceeded",
            omlx_code: "prefill_memory_exceeded",
            estimated_bytes: 19_756_849_561,
            limit_bytes: 15_032_385_536,
          },
        });
      } else {
        sendJson(res, 400, {
          detail,
          omlx_code: "prefill_memory_exceeded",
          estimated_bytes: 19_756_849_561,
          limit_bytes: 15_032_385_536,
        });
      }
      return true;
    }
    case "prefill_memory_aborted": {
      const detail = "oMLX memory guard: request aborted during prefill to protect system memory.";
      sendJson(res, 400, {
        type: "error",
        error: {
          message: detail,
          type: "invalid_request_error",
          param: null,
          code: "prefill_memory_aborted",
          omlx_code: "prefill_memory_aborted",
          estimated_bytes: 21_474_836_480,
          limit_bytes: 15_032_385_536,
        },
      });
      return true;
    }
    case "aborted":
      sendError(res, pathname, 409, "Request aborted due to model unload.");
      return true;
    case "not_found":
      sendError(res, pathname, 404, "Model not found: mock-missing-model");
      return true;
    case "not_loaded":
      sendError(res, pathname, 400, "Model not loaded.");
      return true;
    case "model_busy":
      sendError(res, pathname, 409, "Model is busy handling active requests.");
      return true;
    case "validation_error":
      sendError(
        res,
        pathname,
        isAnthropicRoute(pathname) ? 400 : 422,
        "body -> messages: field required",
        { param: "messages" },
      );
      return true;
    case "invalid_image":
      sendError(
        res,
        pathname,
        400,
        "Could not decode image: unsupported or corrupted image data.",
        {
          param: "image_url",
          code: "invalid_image",
        },
      );
      return true;
    case "unsupported_media":
      sendError(
        res,
        pathname,
        415,
        "Unsupported media type. Expected image/png, image/jpeg, or image/webp.",
      );
      return true;
    case "payload_too_large":
      sendError(res, pathname, 413, "Request body exceeds maximum allowed size (32 MB).");
      return true;
    default:
      return false;
  }
}

async function readBodyBuffer(req, maxBytes = 32 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error("Payload too large");
      err.code = "PAYLOAD_TOO_LARGE";
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseMultipartSummary(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || "");
  if (!match) return { fields: {}, files: [] };
  const boundary = `--${(match[1] || match[2]).trim()}`;
  const raw = buffer.toString("latin1");
  const sections = raw.split(boundary).slice(1, -1);
  const fields = {};
  const files = [];

  for (const section of sections) {
    const headerEnd = section.indexOf("\r\n\r\n");
    if (headerEnd === -1) continue;
    const headerText = section.slice(0, headerEnd);
    const bodyText = section.slice(headerEnd + 4).replace(/\r\n$/, "");
    const nameMatch = /name="([^"]+)"/i.exec(headerText);
    const fileMatch = /filename="([^"]+)"/i.exec(headerText);
    const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headerText);
    const name = nameMatch ? nameMatch[1] : "file";
    if (fileMatch) {
      files.push({
        field: name,
        filename: fileMatch[1],
        content_type: typeMatch ? typeMatch[1].trim() : "application/octet-stream",
        size_bytes: Buffer.byteLength(bodyText, "latin1"),
      });
    } else {
      fields[name] = bodyText;
    }
  }
  return { fields, files };
}

function extractPromptAndImages(body, multipart) {
  let promptText = "";
  let imageCount = multipart ? multipart.files.length : 0;

  if (body?.prompt) {
    promptText = Array.isArray(body.prompt) ? String(body.prompt[0] ?? "") : String(body.prompt);
  }
  if (typeof body?.input === "string") {
    promptText = body.input;
  } else if (Array.isArray(body?.input)) {
    for (const item of body.input) {
      const content = item?.content;
      if (typeof content === "string") promptText += ` ${content}`;
      if (Array.isArray(content)) {
        for (const part of content) {
          if (part?.type === "input_text" || part?.type === "text") {
            promptText += ` ${part.text ?? ""}`;
          } else if (
            part?.type === "input_image" ||
            part?.type === "image_url" ||
            part?.type === "image"
          ) {
            imageCount += 1;
          }
        }
      }
    }
  }
  if (Array.isArray(body?.messages)) {
    for (const msg of body.messages) {
      if (typeof msg?.content === "string") {
        promptText += ` ${msg.content}`;
      } else if (Array.isArray(msg?.content)) {
        for (const part of msg.content) {
          if (part?.type === "text") {
            promptText += ` ${part.text ?? ""}`;
          } else if (
            part?.type === "image_url" ||
            part?.type === "image" ||
            part?.type === "input_image"
          ) {
            imageCount += 1;
          }
        }
      }
    }
  }
  if (multipart?.fields?.prompt) {
    promptText += ` ${multipart.fields.prompt}`;
  }
  return { promptText: promptText.trim(), imageCount };
}

function buildMockReply(promptText, imageCount, modelId, scenario) {
  if (scenario === "empty") return "";
  if (imageCount > 0) {
    const plural = imageCount === 1 ? "image" : `${imageCount} images`;
    return `[mock:${modelId}] Caption for ${plural}: A crisp, well-lit scene featuring clear foreground subjects, natural lighting, and balanced composition.${promptText ? ` Prompt noted: "${promptText.slice(0, 80)}".` : ""}`;
  }
  return `[mock:${modelId}] Mock local inference response.${promptText ? ` You said: "${promptText.slice(0, 120)}".` : ""}`;
}

function cacheModeHeader(req) {
  const cache = String(req.headers["x-omlx-cache"] || "").toLowerCase();
  if (cache === "off") return "bypass";
  const store = String(req.headers["x-omlx-cache-store"] || "").toLowerCase();
  if (store === "off") return "read-only";
  return "default";
}

function splitChunks(text, chunkSize = 24) {
  if (!text) return [];
  const out = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    out.push(text.slice(i, i + chunkSize));
  }
  return out;
}

function modelInfoEntry(model) {
  return {
    id: model.id,
    object: "model",
    created: 1733000000,
    owned_by: "omlx-mock",
    max_model_len: model.max_context_window,
    loaded: model.loaded,
    supports_vision: model.supports_vision,
  };
}

function toSafeModel(model) {
  return { ...model };
}

export function createMockHandler(options = {}) {
  const defaultAuthDisabled = Boolean(options.noAuth);
  const defaultDelayMs = Number.isFinite(options.delayMs) ? options.delayMs : 0;
  let state = createInitialState();

  function isSubKey(token) {
    if (!token) return false;
    return token === SUB_API_KEY || state.subKeys.some((k) => k.raw_key === token);
  }

  function hasValidAdminSession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE_NAME];
    return Boolean(sid && state.sessions.has(sid));
  }

  function checkAuth(
    req,
    token,
    scenario,
    { level = "inference", acceptSubKeyOnAdmin = false } = {},
  ) {
    if (defaultAuthDisabled || state.settings.skip_api_key_verification || scenario === "no_auth") {
      return { ok: true };
    }
    if (level === "inference" && state.settings.allow_unauthenticated_inference) {
      return { ok: true };
    }
    if (level === "admin" && hasValidAdminSession(req)) {
      return { ok: true };
    }
    if (!token) {
      return { ok: false, detail: "Missing authentication credentials" };
    }
    if (token === MAIN_API_KEY || KEY_SCENARIOS[token]) {
      return { ok: true };
    }
    if (isSubKey(token)) {
      if (level === "inference" || acceptSubKeyOnAdmin) return { ok: true };
      return { ok: false, detail: "Sub keys are not allowed on admin endpoints" };
    }
    return { ok: false, detail: "Invalid API key" };
  }

  return async function handleRequest(req, res) {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Accept, X-oMLX-Cache, X-oMLX-Cache-Store, X-oMLX-Mock-Scenario, anthropic-version, x-api-key",
    );
    res.setHeader(
      "Access-Control-Expose-Headers",
      "X-oMLX-Request-ID, Retry-After, X-oMLX-Mock-Cache-Mode",
    );

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1:8000"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = (req.method || "GET").toUpperCase();
    const token =
      getBearerToken(req) ||
      (typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"] : null);
    const scenario = resolveScenario(req, url, token, "ok");
    const delayMs = resolveDelayMs(url, scenario, defaultDelayMs);

    if (delayMs > 0) {
      await sleep(delayMs);
    }

    // Mock helper routes (no auth required)
    if (method === "GET" && pathname === "/__mock/scenarios") {
      return sendJson(res, 200, {
        main_api_key: MAIN_API_KEY,
        sub_api_key: SUB_API_KEY,
        key_scenarios: KEY_SCENARIOS,
        scenarios: SCENARIO_DOCS,
        query_params: ["mock_scenario", "mock", "mock_delay"],
        headers: ["X-oMLX-Mock-Scenario", "X-oMLX-Cache", "X-oMLX-Cache-Store"],
      });
    }
    if (method === "POST" && pathname === "/__mock/reset") {
      state = createInitialState();
      return sendJson(res, 200, { status: "ok", message: "Mock state reset" });
    }

    // Parse body once for mutating requests
    let rawBody = null;
    let jsonBody = {};
    let multipart = null;
    if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
      const contentType = req.headers["content-type"] || "";
      try {
        rawBody = await readBodyBuffer(req);
      } catch (err) {
        if (err.code === "PAYLOAD_TOO_LARGE") {
          return sendError(
            res,
            pathname,
            413,
            "Request body exceeds maximum allowed size (32 MB).",
          );
        }
        throw err;
      }
      if (rawBody.length > 0) {
        if (contentType.includes("multipart/form-data")) {
          multipart = parseMultipartSummary(rawBody, contentType);
        } else if (contentType.includes("application/json")) {
          try {
            jsonBody = JSON.parse(rawBody.toString("utf8"));
          } catch {
            return sendError(res, pathname, 400, "Invalid JSON request body.");
          }
        }
      }
    }

    // Health check (unauthenticated)
    if (method === "GET" && pathname === "/health") {
      if (scenario === "loading") {
        return sendJson(res, 503, {
          status: "loading",
          default_model: state.settings.default_model,
          engine_pool: {
            model_count: state.models.length,
            loaded_count: 0,
            final_ceiling: 30_064_771_072,
            current_model_memory: 0,
          },
          mcp: null,
          pid: process.pid,
        });
      }
      if (sendScenarioError(res, pathname, scenario)) return;
      const loaded = state.models.filter((m) => m.loaded);
      return sendJson(res, 200, {
        status: "healthy",
        default_model: state.settings.default_model,
        engine_pool: {
          model_count: state.models.length,
          loaded_count: loaded.length,
          final_ceiling: 30_064_771_072,
          current_model_memory: loaded.reduce((acc, m) => acc + m.memory_bytes, 0),
        },
        mcp: null,
        pid: process.pid,
      });
    }

    // OpenAPI summary
    if (method === "GET" && pathname === "/openapi.json") {
      return sendJson(res, 200, {
        openapi: "3.1.0",
        info: { title: "oMLX Mock Server", version: "0.0.0-mock" },
        paths: {
          "/health": {},
          "/api/status": {},
          "/v1/models": {},
          "/v1/models/status": {},
          "/v1/chat/completions": {},
          "/v1/completions": {},
          "/v1/messages": {},
          "/v1/messages/count_tokens": {},
          "/v1/responses": {},
          "/v1/uploads": {},
          "/admin/api/login": {},
          "/admin/api/logout": {},
          "/admin/api/server-info": {},
          "/admin/api/global-settings": {},
          "/admin/api/stats": {},
          "/admin/api/activity": {},
          "/admin/api/models": {},
        },
      });
    }

    // Admin login / logout / setup (before admin auth gate)
    if (method === "POST" && pathname === "/admin/api/login") {
      if (scenario === "no_key_configured") {
        return sendError(
          res,
          pathname,
          400,
          "No API key configured. Please set up an API key first.",
        );
      }
      if (sendScenarioError(res, pathname, scenario)) return;
      const suppliedKey = jsonBody?.api_key;
      if (suppliedKey !== MAIN_API_KEY) {
        return sendError(res, pathname, 401, "Invalid API key");
      }
      const sid = randomUUID();
      state.sessions.add(sid);
      const maxAge = jsonBody?.remember ? 30 * 24 * 3600 : 24 * 3600;
      return sendJson(
        res,
        200,
        { success: true },
        {
          "Set-Cookie": `${SESSION_COOKIE_NAME}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`,
        },
      );
    }

    if (method === "POST" && pathname === "/admin/api/logout") {
      const cookies = parseCookies(req.headers.cookie);
      const sid = cookies[SESSION_COOKIE_NAME];
      if (sid) state.sessions.delete(sid);
      return sendJson(
        res,
        200,
        { success: true },
        {
          "Set-Cookie": `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
        },
      );
    }

    if (method === "POST" && pathname === "/admin/api/setup-api-key") {
      if (sendScenarioError(res, pathname, scenario)) return;
      return sendJson(res, 200, { success: true, message: "Mock API key already configured." });
    }

    // Lightweight server status
    if (method === "GET" && pathname === "/api/status") {
      const auth = checkAuth(req, token, scenario, { level: "inference" });
      if (!auth.ok) return sendError(res, pathname, 401, auth.detail);
      if (sendScenarioError(res, pathname, scenario)) return;
      const loaded = state.models.filter((m) => m.loaded);
      return sendJson(res, 200, {
        status: "ok",
        models_discovered: state.models.length,
        models_loaded: loaded.length,
        loaded_models: loaded.map((m) => m.id),
        model_memory_used: loaded.reduce((acc, m) => acc + m.memory_bytes, 0),
        model_memory_max: 30_064_771_072,
      });
    }

    // Admin API routes
    if (pathname.startsWith("/admin/api/")) {
      const isLoadOrMtplx = /^\/admin\/api\/models\/[^/]+\/(load|import-mtplx)$/.test(pathname);
      const auth = checkAuth(req, token, scenario, {
        level: "admin",
        acceptSubKeyOnAdmin: isLoadOrMtplx,
      });
      if (!auth.ok) return sendError(res, pathname, 401, auth.detail);
      if (sendScenarioError(res, pathname, scenario)) return;

      return handleAdminRoute({ req, res, method, pathname, url, jsonBody, scenario, state });
    }

    // Inference routes (/v1/*, /tokenize, /detokenize)
    if (isApiRoute(pathname)) {
      const auth = checkAuth(req, token, scenario, { level: "inference" });
      if (!auth.ok) return sendError(res, pathname, 401, auth.detail);
      if (sendScenarioError(res, pathname, scenario)) return;

      return handleInferenceRoute({
        req,
        res,
        method,
        pathname,
        url,
        jsonBody,
        multipart,
        scenario,
        state,
      });
    }

    return sendError(res, pathname, 404, `Route not found: ${method} ${pathname}`);
  };
}

function handleAdminRoute({ res, method, pathname, url, jsonBody, scenario, state }) {
  // Server and settings
  if (method === "GET" && pathname === "/admin/api/server-info") {
    return sendJson(res, 200, {
      host: state.settings.host,
      port: state.settings.port,
      aliases: state.settings.server_aliases,
    });
  }
  if (method === "GET" && pathname === "/admin/api/global-settings") {
    return sendJson(res, 200, state.settings);
  }
  if (method === "GET" && pathname === "/admin/api/global-settings/defaults") {
    return sendJson(res, 200, DEFAULT_GLOBAL_SETTINGS);
  }
  if (method === "POST" && pathname === "/admin/api/global-settings") {
    const runtimeApplied = [];
    for (const [key, value] of Object.entries(jsonBody || {})) {
      state.settings[key] = value;
      if (key !== "host" && key !== "port") runtimeApplied.push(key);
    }
    return sendJson(res, 200, {
      status: "ok",
      settings: state.settings,
      runtime_applied: runtimeApplied,
      restart_required: runtimeApplied.length < Object.keys(jsonBody || {}).length,
    });
  }
  if (method === "POST" && pathname === "/admin/api/server/restart") {
    if (scenario === "not_supervised") {
      return sendError(
        res,
        pathname,
        409,
        "Restart is only available when running under a supervisor.",
      );
    }
    return sendJson(res, 200, { status: "restarting", message: "Mock restart scheduled." });
  }
  if (method === "POST" && pathname === "/admin/api/sub-keys") {
    const id = `sub-${randomUUID().slice(0, 6)}`;
    const rawKey = `omlx-sub-${randomUUID().slice(0, 12)}`;
    const entry = {
      id,
      label: jsonBody?.label || "untitled",
      key_prefix: `${rawKey.slice(0, 12)}...`,
      created_at: new Date().toISOString(),
      raw_key: rawKey,
    };
    state.subKeys.push(entry);
    return sendJson(res, 200, { status: "ok", sub_key: entry, api_key: rawKey });
  }
  if (method === "DELETE" && pathname === "/admin/api/sub-keys") {
    const target = jsonBody?.id || jsonBody?.api_key || url.searchParams.get("id");
    state.subKeys = state.subKeys.filter((k) => k.id !== target && k.raw_key !== target);
    return sendJson(res, 200, { status: "ok", remaining: state.subKeys.length });
  }

  // Status and logs
  if (method === "GET" && pathname === "/admin/api/stats") {
    const scope = url.searchParams.get("scope") === "alltime" ? "alltime" : "session";
    const modelFilter = url.searchParams.get("model");
    const loaded = state.models.filter((m) => m.loaded && (!modelFilter || m.id === modelFilter));
    return sendJson(res, 200, {
      scope,
      model: modelFilter || null,
      ...state.stats[scope],
      loaded_models: loaded.map((m) => ({
        id: m.id,
        memory_bytes: m.memory_bytes,
        supports_vision: m.supports_vision,
      })),
    });
  }
  if (method === "GET" && pathname === "/admin/api/activity") {
    const loaded = state.models.filter((m) => m.loaded);
    return sendJson(res, 200, {
      timestamp: Date.now(),
      models: loaded.map((m) => ({
        model_id: m.id,
        status: "idle",
        active_requests: 0,
        waiting_requests: 0,
        prefilling: [],
        generating: [],
        waiting: [],
      })),
    });
  }
  if (method === "POST" && pathname === "/admin/api/stats/clear") {
    state.stats.session = {
      requests_total: 0,
      requests_succeeded: 0,
      requests_failed: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      avg_prefill_tok_per_sec: 0,
      avg_decode_tok_per_sec: 0,
      hot_cache_hit_rate: 0,
      ssd_cache_hit_rate: 0,
    };
    return sendJson(res, 200, { status: "ok" });
  }
  if (method === "POST" && pathname === "/admin/api/stats/clear-alltime") {
    state.stats.alltime = {
      requests_total: 0,
      requests_succeeded: 0,
      requests_failed: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      avg_prefill_tok_per_sec: 0,
      avg_decode_tok_per_sec: 0,
      hot_cache_hit_rate: 0,
      ssd_cache_hit_rate: 0,
    };
    return sendJson(res, 200, { status: "ok" });
  }
  if (method === "GET" && pathname === "/admin/api/usage") {
    const range = url.searchParams.get("range") || "7d";
    const model = url.searchParams.get("model") || null;
    return sendJson(res, 200, {
      range,
      model,
      totals: { requests: 124, prompt_tokens: 51200, completion_tokens: 14800 },
      buckets: [
        { ts: "2026-12-21T00:00:00Z", requests: 58, prompt_tokens: 24100, completion_tokens: 6900 },
        { ts: "2026-12-22T00:00:00Z", requests: 66, prompt_tokens: 27100, completion_tokens: 7900 },
      ],
    });
  }
  if (method === "GET" && pathname === "/admin/api/logs") {
    const lines = Number.parseInt(url.searchParams.get("lines") || "50", 10);
    const file = url.searchParams.get("file") || "server.log";
    const sample = [
      "2026-12-22 16:40:01 INFO omlx.server: Mock server started on 127.0.0.1:8000",
      "2026-12-22 16:40:03 INFO omlx.engine_pool: Loaded Qwen2.5-VL-7B-Instruct-4bit (5.5 GB)",
      "2026-12-22 16:42:18 INFO omlx.server: POST /v1/chat/completions -> 200",
    ].slice(-Math.max(1, lines));
    return sendJson(res, 200, { file, lines: sample });
  }
  if (method === "GET" && pathname === "/admin/api/device-info") {
    return sendJson(res, 200, DEFAULT_DEVICE_INFO);
  }
  if (method === "POST" && pathname === "/admin/api/ssd-cache/clear") {
    return sendJson(res, 200, { status: "ok", freed_bytes: 2_147_483_648 });
  }
  if (method === "POST" && pathname === "/admin/api/hot-cache/clear") {
    return sendJson(res, 200, { status: "ok", freed_bytes: 536_870_912 });
  }

  // Models list & reload
  if (method === "GET" && pathname === "/admin/api/models") {
    return sendJson(res, 200, {
      models: scenario === "empty" ? [] : state.models.map(toSafeModel),
    });
  }
  if (method === "POST" && pathname === "/admin/api/reload") {
    return sendJson(res, 200, { status: "ok", model_count: state.models.length });
  }

  // Per-model admin routes
  const modelMatch = /^\/admin\/api\/models\/([^/]+)(\/.*)?$/.exec(pathname);
  if (modelMatch) {
    const modelId = decodeURIComponent(modelMatch[1]);
    const rest = modelMatch[2] || "";
    const model = state.models.find((m) => m.id === modelId);
    if (!model) {
      return sendError(res, pathname, 404, `Model not found: ${modelId}`);
    }

    if (method === "POST" && rest === "/load") {
      if (scenario === "loading") {
        return sendError(res, pathname, 409, `Model still loading: ${modelId}`);
      }
      model.loaded = true;
      model.memory_bytes = model.size_bytes;
      return sendJson(res, 200, { status: "ok", model_id: modelId, message: `Loaded ${modelId}` });
    }
    if (method === "POST" && rest === "/unload") {
      if (scenario === "loading") {
        return sendError(res, pathname, 409, `Model still loading: ${modelId}`);
      }
      if (scenario === "unloading") {
        return sendJson(res, 202, {
          status: "unloading",
          model_id: modelId,
          message: `Aborting active requests before unloading ${modelId}`,
        });
      }
      if (!model.loaded) {
        return sendError(res, pathname, 400, `Model not loaded: ${modelId}`);
      }
      model.loaded = false;
      model.memory_bytes = 0;
      return sendJson(res, 200, { status: "ok", model_id: modelId });
    }
    if (method === "POST" && rest === "/import-mtplx") {
      return sendJson(res, 200, { status: "ok", model_id: modelId });
    }
    const abortMatch = /^\/requests\/([^/]+)\/abort$/.exec(rest);
    if (method === "POST" && abortMatch) {
      return sendJson(res, 200, {
        status: "aborted",
        model_id: modelId,
        request_id: abortMatch[1],
      });
    }
    if (method === "PUT" && rest === "/settings") {
      model.settings = { ...model.settings, ...(jsonBody || {}) };
      return sendJson(res, 200, { status: "ok", model_id: modelId, settings: model.settings });
    }
    if (method === "POST" && rest === "/settings/reset") {
      model.settings = {
        temperature: 0.2,
        top_p: 0.9,
        max_tokens: 512,
        context_length: 8192,
        alias: null,
        pinned: false,
      };
      return sendJson(res, 200, { status: "ok", model_id: modelId, settings: model.settings });
    }
    if (method === "GET" && rest === "/settings/optimal") {
      return sendJson(res, 200, {
        model_id: modelId,
        available: true,
        recommended: { temperature: 0.2, top_p: 0.9, prefill_chunk_size: 2048 },
      });
    }
    if (method === "POST" && rest === "/settings/optimal") {
      return sendJson(res, 200, { status: "ok", model_id: modelId, applied: true });
    }
    if (method === "POST" && rest === "/settings/recipe") {
      return sendJson(res, 200, {
        status: "ok",
        model_id: modelId,
        applied_recipe: jsonBody?.recipe || "default",
      });
    }
    if (method === "GET" && rest === "/lora-adapters") {
      return sendJson(res, 200, { model_id: modelId, adapters: [] });
    }
    if (method === "GET" && rest === "/profiles") {
      return sendJson(res, 200, {
        model_id: modelId,
        profiles: state.profilesByModel[modelId] || [],
      });
    }
    if (method === "POST" && rest === "/profiles") {
      const list = state.profilesByModel[modelId] || [];
      const created = { name: jsonBody?.name || "profile", settings: jsonBody?.settings || {} };
      list.push(created);
      state.profilesByModel[modelId] = list;
      return sendJson(res, 200, { status: "ok", profile: created });
    }
    const profileMatch = /^\/profiles\/([^/]+)(\/apply)?$/.exec(rest);
    if (profileMatch) {
      const name = decodeURIComponent(profileMatch[1]);
      const isApply = Boolean(profileMatch[2]);
      const list = state.profilesByModel[modelId] || [];
      const existing = list.find((p) => p.name === name);
      if (!existing) return sendError(res, pathname, 404, `Profile not found: ${name}`);
      if (method === "PUT" && !isApply) {
        existing.settings = { ...existing.settings, ...(jsonBody?.settings || {}) };
        return sendJson(res, 200, { status: "ok", profile: existing });
      }
      if (method === "DELETE" && !isApply) {
        state.profilesByModel[modelId] = list.filter((p) => p.name !== name);
        return sendJson(res, 200, { status: "ok" });
      }
      if (method === "POST" && isApply) {
        model.settings = { ...model.settings, ...existing.settings };
        return sendJson(res, 200, {
          status: "ok",
          model_id: modelId,
          applied: name,
          settings: model.settings,
        });
      }
    }
  }

  // Profile templates
  if (method === "GET" && pathname === "/admin/api/profile-templates") {
    return sendJson(res, 200, { templates: state.profileTemplates });
  }
  if (method === "POST" && pathname === "/admin/api/profile-templates") {
    const template = { name: jsonBody?.name || "template", settings: jsonBody?.settings || {} };
    state.profileTemplates.push(template);
    return sendJson(res, 200, { status: "ok", template });
  }
  const tplMatch = /^\/admin\/api\/profile-templates\/([^/]+)$/.exec(pathname);
  if (tplMatch) {
    const name = decodeURIComponent(tplMatch[1]);
    if (method === "PUT") {
      const tpl = state.profileTemplates.find((t) => t.name === name);
      if (!tpl) return sendError(res, pathname, 404, `Template not found: ${name}`);
      tpl.settings = { ...tpl.settings, ...(jsonBody?.settings || {}) };
      return sendJson(res, 200, { status: "ok", template: tpl });
    }
    if (method === "DELETE") {
      state.profileTemplates = state.profileTemplates.filter((t) => t.name !== name);
      return sendJson(res, 200, { status: "ok" });
    }
  }

  // Hugging Face & ModelScope download routes
  const hubMatch = /^\/admin\/api\/(hf|ms)(\/.*)$/.exec(pathname);
  if (hubMatch) {
    const hub = hubMatch[1];
    const rest = hubMatch[2];
    const tasks = hub === "hf" ? state.hfTasks : state.msTasks;

    if (method === "GET" && (rest === "/search" || rest === "/recommended")) {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const fmt = url.searchParams.get("model_format") || "mlx";
      const items =
        scenario === "empty"
          ? []
          : SAMPLE_HF_REPOS.filter(
              (r) =>
                (fmt === "all" || r.model_format === fmt) &&
                (!q || r.repo_id.toLowerCase().includes(q)),
            );
      return sendJson(res, 200, { results: items, model_format: fmt });
    }
    if (method === "GET" && rest === "/recommendations") {
      return sendJson(res, 200, {
        best_match: [SAMPLE_HF_REPOS[0]],
        bigger: [SAMPLE_HF_REPOS[1]],
        more_bits: [],
        faster: [SAMPLE_HF_REPOS[2]],
        needs_higher_limit: [],
      });
    }
    if (method === "GET" && rest === "/model-info") {
      const repoId = url.searchParams.get("repo_id") || SAMPLE_HF_REPOS[0].repo_id;
      return sendJson(res, 200, {
        repo_id: repoId,
        files: [
          {
            path: "config.json",
            size_bytes: 1204,
            required: true,
            preselected: true,
            group: null,
            mmproj: false,
            local: false,
          },
          {
            path: "model.safetensors",
            size_bytes: 5_242_880_000,
            required: true,
            preselected: true,
            group: null,
            mmproj: false,
            local: false,
          },
        ],
      });
    }
    if (method === "POST" && rest === "/download") {
      const taskId = `${hub}-${randomUUID().slice(0, 8)}`;
      const task = {
        task_id: taskId,
        repo_id: jsonBody?.repo_id || "mlx-community/Qwen2.5-VL-7B-Instruct-4bit",
        files: jsonBody?.files || null,
        status: "downloading",
        progress: 25,
        bytes_downloaded: 1_250_000_000,
        bytes_total: 5_000_000_000,
        speed_bytes_per_sec: 84_000_000,
        error: null,
      };
      tasks.push(task);
      return sendJson(res, 200, { status: "started", task_id: taskId, task });
    }
    if (method === "GET" && rest === "/tasks") {
      return sendJson(res, 200, { tasks });
    }
    const taskAction = /^\/(cancel|retry|task)\/([^/]+)$/.exec(rest);
    if (taskAction) {
      const action = taskAction[1];
      const taskId = taskAction[2];
      const task = tasks.find((t) => t.task_id === taskId);
      if (!task) return sendError(res, pathname, 404, `Task not found: ${taskId}`);
      if (method === "POST" && action === "cancel") {
        task.status = "cancelled";
        return sendJson(res, 200, { status: "cancelled", task_id: taskId });
      }
      if (method === "POST" && action === "retry") {
        task.status = "downloading";
        return sendJson(res, 200, { status: "downloading", task_id: taskId });
      }
      if (method === "DELETE" && action === "task") {
        const idx = tasks.indexOf(task);
        tasks.splice(idx, 1);
        return sendJson(res, 200, { status: "deleted", task_id: taskId });
      }
    }
    if (method === "GET" && rest === "/models") {
      return sendJson(res, 200, {
        models: state.models.map((m) => ({
          name: m.id,
          size_bytes: m.size_bytes,
          format: m.format,
        })),
      });
    }
    const delModelMatch = /^\/models\/([^/]+)$/.exec(rest);
    if (method === "DELETE" && delModelMatch) {
      return sendJson(res, 200, {
        status: "deleted",
        model_name: decodeURIComponent(delModelMatch[1]),
      });
    }
  }

  // Upload routes
  if (pathname.startsWith("/admin/api/upload/")) {
    if (method === "POST" && pathname === "/admin/api/upload/validate-token") {
      return sendJson(res, 200, { valid: true, username: "mock-user" });
    }
    if (method === "GET" && pathname === "/admin/api/upload/oq-models") {
      return sendJson(res, 200, {
        models: state.models.map((m) => ({ id: m.id, size_bytes: m.size_bytes })),
      });
    }
    if (method === "POST" && pathname === "/admin/api/upload/start") {
      const taskId = `upload-${randomUUID().slice(0, 8)}`;
      const task = { task_id: taskId, status: "uploading", progress: 40 };
      state.uploadTasks.push(task);
      return sendJson(res, 200, { status: "started", task_id: taskId });
    }
    if (method === "GET" && pathname === "/admin/api/upload/tasks") {
      return sendJson(res, 200, { tasks: state.uploadTasks });
    }
    const upMatch = /^\/admin\/api\/upload\/(cancel|task)\/([^/]+)$/.exec(pathname);
    if (upMatch) {
      const [, action, taskId] = upMatch;
      if (method === "POST" && action === "cancel") {
        return sendJson(res, 200, { status: "cancelled", task_id: taskId });
      }
      if (method === "DELETE" && action === "task") {
        state.uploadTasks = state.uploadTasks.filter((t) => t.task_id !== taskId);
        return sendJson(res, 200, { status: "deleted", task_id: taskId });
      }
    }
  }

  // oQ quantization routes
  if (pathname.startsWith("/admin/api/oq/")) {
    if (method === "GET" && pathname === "/admin/api/oq/models") {
      return sendJson(res, 200, { models: state.models.map((m) => ({ id: m.id, path: m.path })) });
    }
    if (method === "GET" && pathname === "/admin/api/oq/estimate") {
      return sendJson(res, 200, {
        model_path: url.searchParams.get("model_path"),
        oq_level: url.searchParams.get("oq_level") || "oQ4",
        estimated_size_bytes: 4_100_000_000,
      });
    }
    if (method === "POST" && pathname === "/admin/api/oq/start") {
      const taskId = `oq-${randomUUID().slice(0, 8)}`;
      const task = {
        task_id: taskId,
        status: "running",
        progress: 15,
        oq_level: jsonBody?.oq_level || "oQ4",
      };
      state.oqTasks.push(task);
      return sendJson(res, 200, { status: "started", task_id: taskId });
    }
    if (method === "GET" && pathname === "/admin/api/oq/tasks") {
      return sendJson(res, 200, { tasks: state.oqTasks });
    }
    const oqMatch = /^\/admin\/api\/oq\/(cancel|task)\/([^/]+)$/.exec(pathname);
    if (oqMatch) {
      const [, action, taskId] = oqMatch;
      if (method === "POST" && action === "cancel") {
        return sendJson(res, 200, { status: "cancelled", task_id: taskId });
      }
      if (method === "DELETE" && action === "task") {
        state.oqTasks = state.oqTasks.filter((t) => t.task_id !== taskId);
        return sendJson(res, 200, { status: "deleted", task_id: taskId });
      }
    }
  }

  // Benchmarks (throughput, context, accuracy, ane-tune)
  if (pathname.startsWith("/admin/api/bench/")) {
    if (
      method === "GET" &&
      (pathname === "/admin/api/bench/active" || pathname === "/admin/api/bench/context/active")
    ) {
      return sendJson(res, 200, { active: null, queue: state.benchQueue });
    }
    const queueDel = /^\/admin\/api\/bench\/queue\/([^/]+)$/.exec(pathname);
    if (method === "DELETE" && queueDel) {
      state.benchQueue = state.benchQueue.filter((q) => q.queue_id !== queueDel[1]);
      return sendJson(res, 200, { status: "deleted", queue_id: queueDel[1] });
    }
    if (method === "POST" && /\/start$/.test(pathname)) {
      const benchId = `bench-${randomUUID().slice(0, 8)}`;
      if (scenario === "queued") {
        state.benchQueue.push({ queue_id: benchId, status: "queued" });
        return sendJson(res, 200, { status: "queued", queue_id: benchId, bench_id: benchId });
      }
      const result = {
        bench_id: benchId,
        status: "completed",
        prefill_tok_per_sec: 842.5,
        decode_tok_per_sec: 58.1,
        ttft_ms: 142.3,
      };
      state.benches.set(benchId, result);
      return sendJson(res, 200, { status: "started", bench_id: benchId });
    }
    const streamMatch = /\/([^/]+)\/stream$/.exec(pathname);
    if (method === "GET" && streamMatch) {
      sendSseStart(res);
      writeSse(
        res,
        { bench_id: streamMatch[1], progress: 50, decode_tok_per_sec: 56.4 },
        "progress",
      );
      writeSse(
        res,
        { bench_id: streamMatch[1], status: "completed", decode_tok_per_sec: 58.1 },
        "done",
      );
      res.end();
      return;
    }
    const resultMatch = /\/([^/]+)\/results$/.exec(pathname);
    if (method === "GET" && resultMatch) {
      return sendJson(
        res,
        200,
        state.benches.get(resultMatch[1]) || {
          bench_id: resultMatch[1],
          status: "completed",
          prefill_tok_per_sec: 842.5,
          decode_tok_per_sec: 58.1,
        },
      );
    }
    const cancelMatch = /\/([^/]+)\/cancel$/.exec(pathname);
    if (method === "POST" && cancelMatch) {
      return sendJson(res, 200, { status: "cancelled", bench_id: cancelMatch[1] });
    }
  }

  return sendError(res, pathname, 404, `Admin route not found: ${method} ${pathname}`);
}

function handleInferenceRoute({
  req,
  res,
  method,
  pathname,
  jsonBody,
  multipart,
  scenario,
  state,
}) {
  const cacheMode = cacheModeHeader(req);
  const requestId = newRequestId();

  // Models listing and management
  if (method === "GET" && pathname === "/v1/models") {
    return sendJson(res, 200, {
      object: "list",
      data: scenario === "empty" ? [] : state.models.map(modelInfoEntry),
    });
  }
  if (method === "GET" && pathname === "/v1/models/status") {
    return sendJson(res, 200, {
      models: scenario === "empty" ? [] : state.models.map(toSafeModel),
    });
  }
  const v1ModelAction = /^\/v1\/models\/([^/]+)\/(load|unload)$/.exec(pathname);
  if (method === "POST" && v1ModelAction) {
    const modelId = decodeURIComponent(v1ModelAction[1]);
    const action = v1ModelAction[2];
    const model = state.models.find((m) => m.id === modelId);
    if (!model) return sendError(res, pathname, 404, `Model not found: ${modelId}`);
    if (action === "load") {
      if (scenario === "loading")
        return sendError(res, pathname, 409, `Model still loading: ${modelId}`);
      model.loaded = true;
      model.memory_bytes = model.size_bytes;
      return sendJson(res, 200, { status: "ok", model_id: modelId, message: `Loaded ${modelId}` });
    }
    if (!model.loaded) return sendError(res, pathname, 400, `Model not loaded: ${modelId}`);
    model.loaded = false;
    model.memory_bytes = 0;
    return sendJson(res, 200, { status: "ok", model_id: modelId });
  }
  const v1ModelGet = /^\/v1\/models\/(.+)$/.exec(pathname);
  if (method === "GET" && v1ModelGet) {
    const modelId = decodeURIComponent(v1ModelGet[1]);
    const model = state.models.find((m) => m.id === modelId);
    if (!model) return sendError(res, pathname, 404, `Model not found: ${modelId}`);
    return sendJson(res, 200, modelInfoEntry(model));
  }

  // Image / file upload endpoint (for captions frontend development)
  if (method === "POST" && (pathname === "/v1/uploads" || pathname === "/v1/files")) {
    const files = multipart?.files || [];
    const fallbackFile =
      files.length === 0 && (jsonBody?.filename || jsonBody?.image_url || jsonBody?.data)
        ? [
            {
              filename: jsonBody.filename || "image.png",
              content_type: jsonBody.content_type || "image/png",
              size_bytes: 2048,
            },
          ]
        : [];
    const uploaded = [...files, ...fallbackFile];
    if (uploaded.length === 0) {
      return sendError(
        res,
        pathname,
        400,
        "No image file provided. Send multipart/form-data or JSON payload.",
      );
    }
    const first = uploaded[0];
    if (
      first.content_type &&
      !first.content_type.startsWith("image/") &&
      first.content_type !== "application/octet-stream"
    ) {
      return sendError(res, pathname, 415, `Unsupported media type: ${first.content_type}`);
    }
    const fileId = `file_${randomUUID().slice(0, 12)}`;
    const record = {
      id: fileId,
      object: "file",
      filename: first.filename,
      content_type: first.content_type,
      bytes: first.size_bytes,
      created_at: nowSeconds(),
      purpose: multipart?.fields?.purpose || jsonBody?.purpose || "vision",
      status: "processed",
    };
    state.uploads.set(fileId, record);
    return sendJson(res, 200, record);
  }

  // Tokenize / detokenize
  if (method === "POST" && (pathname === "/tokenize" || pathname === "/v1/tokenize")) {
    const text = String(jsonBody?.prompt ?? jsonBody?.text ?? "");
    const tokens = text
      .split(/\s+/)
      .filter(Boolean)
      .map((_, i) => 1000 + i);
    return sendJson(res, 200, { tokens, count: tokens.length, max_model_len: 32768 });
  }
  if (method === "POST" && (pathname === "/detokenize" || pathname === "/v1/detokenize")) {
    const tokens = Array.isArray(jsonBody?.tokens) ? jsonBody.tokens : [];
    return sendJson(res, 200, { prompt: tokens.map((t) => `tok_${t}`).join(" ") });
  }

  // OpenAI Chat Completions (text + vision images + multipart image upload)
  if (method === "POST" && pathname === "/v1/chat/completions") {
    const modelId = jsonBody?.model || multipart?.fields?.model || state.settings.default_model;
    const stream = Boolean(jsonBody?.stream || multipart?.fields?.stream === "true");
    const { promptText, imageCount } = extractPromptAndImages(jsonBody, multipart);
    const reply = buildMockReply(promptText, imageCount, modelId, scenario);
    const responseHeaders = {
      "X-oMLX-Request-ID": requestId,
      "X-oMLX-Mock-Cache-Mode": cacheMode,
    };

    if (stream) {
      sendSseStart(res, responseHeaders);
      const chunks = splitChunks(reply);
      for (let i = 0; i < chunks.length; i += 1) {
        if (scenario === "stream_error" && i === Math.max(1, Math.floor(chunks.length / 2))) {
          writeSse(res, {
            error: {
              message: "Mock mid-stream inference failure.",
              type: "server_error",
            },
          });
          res.end();
          return;
        }
        writeSse(res, {
          id: `chatcmpl-${requestId}`,
          object: "chat.completion.chunk",
          created: nowSeconds(),
          model: modelId,
          choices: [
            {
              index: 0,
              delta: i === 0 ? { role: "assistant", content: chunks[i] } : { content: chunks[i] },
              finish_reason: null,
            },
          ],
        });
      }
      writeSse(res, {
        id: `chatcmpl-${requestId}`,
        object: "chat.completion.chunk",
        created: nowSeconds(),
        model: modelId,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      });
      writeSse(res, "[DONE]");
      res.end();
      return;
    }

    return sendJson(
      res,
      200,
      {
        id: `chatcmpl-${requestId}`,
        object: "chat.completion",
        created: nowSeconds(),
        model: modelId,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: reply },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: Math.max(1, Math.ceil(promptText.length / 4)) + imageCount * 256,
          completion_tokens: Math.ceil(reply.length / 4),
          total_tokens:
            Math.max(1, Math.ceil((promptText.length + reply.length) / 4)) + imageCount * 256,
        },
      },
      responseHeaders,
    );
  }

  // OpenAI Legacy Completions
  if (method === "POST" && pathname === "/v1/completions") {
    const modelId = jsonBody?.model || state.settings.default_model;
    const isListPrompt = Array.isArray(jsonBody?.prompt);
    const { promptText, imageCount } = extractPromptAndImages(jsonBody, multipart);
    const reply = buildMockReply(promptText, imageCount, modelId, scenario);
    const headers = { "X-oMLX-Mock-Cache-Mode": cacheMode };
    if (!isListPrompt) headers["X-oMLX-Request-ID"] = requestId;

    if (jsonBody?.stream) {
      sendSseStart(res, headers);
      for (const chunk of splitChunks(reply)) {
        writeSse(res, {
          id: `cmpl-${requestId}`,
          object: "text_completion",
          created: nowSeconds(),
          model: modelId,
          choices: [{ text: chunk, index: 0, finish_reason: null }],
        });
      }
      writeSse(res, "[DONE]");
      res.end();
      return;
    }

    const prompts = isListPrompt ? jsonBody.prompt : [promptText];
    return sendJson(
      res,
      200,
      {
        id: `cmpl-${requestId}`,
        object: "text_completion",
        created: nowSeconds(),
        model: modelId,
        choices: prompts.map((p, index) => ({
          text: buildMockReply(String(p), 0, modelId, scenario),
          index,
          finish_reason: "stop",
        })),
        usage: { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 },
      },
      headers,
    );
  }

  // Anthropic Messages API (text + image blocks)
  if (method === "POST" && pathname === "/v1/messages") {
    const modelId = jsonBody?.model || state.settings.default_model;
    const { promptText, imageCount } = extractPromptAndImages(jsonBody, multipart);
    const reply = buildMockReply(promptText, imageCount, modelId, scenario);
    const headers = {
      "X-oMLX-Request-ID": requestId,
      "X-oMLX-Mock-Cache-Mode": cacheMode,
    };

    if (jsonBody?.stream) {
      sendSseStart(res, headers);
      writeSse(
        res,
        {
          type: "message_start",
          message: {
            id: `msg_${requestId}`,
            type: "message",
            role: "assistant",
            model: modelId,
            content: [],
            stop_reason: null,
            usage: { input_tokens: 12, output_tokens: 0 },
          },
        },
        "message_start",
      );
      writeSse(
        res,
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        "content_block_start",
      );
      for (const chunk of splitChunks(reply)) {
        writeSse(
          res,
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: chunk } },
          "content_block_delta",
        );
      }
      if (scenario === "stream_error") {
        writeSse(
          res,
          {
            type: "error",
            error: { type: "api_error", message: "Mock mid-stream Anthropic failure." },
          },
          "error",
        );
        res.end();
        return;
      }
      writeSse(res, { type: "content_block_stop", index: 0 }, "content_block_stop");
      writeSse(
        res,
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 24 } },
        "message_delta",
      );
      writeSse(res, { type: "message_stop" }, "message_stop");
      res.end();
      return;
    }

    return sendJson(
      res,
      200,
      {
        id: `msg_${requestId}`,
        type: "message",
        role: "assistant",
        model: modelId,
        content: [{ type: "text", text: reply }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 12 + imageCount * 256, output_tokens: Math.ceil(reply.length / 4) },
      },
      headers,
    );
  }
  if (method === "POST" && pathname === "/v1/messages/count_tokens") {
    const { promptText, imageCount } = extractPromptAndImages(jsonBody, multipart);
    return sendJson(res, 200, {
      input_tokens: Math.max(1, Math.ceil(promptText.length / 4)) + imageCount * 256,
    });
  }

  // OpenAI Responses API
  if (method === "POST" && pathname === "/v1/responses") {
    const modelId = jsonBody?.model || state.settings.default_model;
    const { promptText, imageCount } = extractPromptAndImages(jsonBody, multipart);
    const reply = buildMockReply(promptText, imageCount, modelId, scenario);
    const responseId = `resp_${randomUUID().slice(0, 12)}`;
    const record = {
      id: responseId,
      object: "response",
      created_at: nowSeconds(),
      status: "completed",
      model: modelId,
      output_text: reply,
      output: [
        {
          id: `msg_${requestId}`,
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: reply, annotations: [] }],
        },
      ],
      usage: {
        input_tokens: 12 + imageCount * 256,
        output_tokens: Math.ceil(reply.length / 4),
        total_tokens: 36 + imageCount * 256,
      },
    };
    state.responses.set(responseId, record);

    const headers = {
      "X-oMLX-Request-ID": requestId,
      "X-oMLX-Mock-Cache-Mode": cacheMode,
    };

    if (jsonBody?.stream) {
      sendSseStart(res, headers);
      writeSse(
        res,
        { type: "response.created", response: { ...record, status: "in_progress", output: [] } },
        "response.created",
      );
      for (const chunk of splitChunks(reply)) {
        writeSse(
          res,
          { type: "response.output_text.delta", delta: chunk },
          "response.output_text.delta",
        );
      }
      if (scenario === "stream_error") {
        writeSse(res, { type: "error", message: "Mock mid-stream responses failure." }, "error");
        res.end();
        return;
      }
      writeSse(res, { type: "response.completed", response: record }, "response.completed");
      res.end();
      return;
    }

    return sendJson(res, 200, record, headers);
  }
  const respMatch = /^\/v1\/responses\/([^/]+)$/.exec(pathname);
  if (respMatch) {
    const id = respMatch[1];
    if (method === "GET") {
      const existing = state.responses.get(id);
      if (!existing) return sendError(res, pathname, 404, `Response not found: ${id}`);
      return sendJson(res, 200, existing);
    }
    if (method === "DELETE") {
      state.responses.delete(id);
      return sendJson(res, 200, { id, object: "response", deleted: true });
    }
  }

  return sendError(res, pathname, 404, `Inference route not found: ${method} ${pathname}`);
}
