import { createServer } from "node:http";
import { MAIN_API_KEY, SUB_API_KEY } from "./fixtures.mjs";
import { createMockHandler } from "./handlers.mjs";

function parseArgs(argv) {
  const args = {
    port: Number.parseInt(process.env.PORT || "8000", 10),
    host: process.env.HOST || "127.0.0.1",
    noAuth: process.env.MOCK_OMLX_NO_AUTH === "1",
    delayMs: Number.parseInt(process.env.MOCK_OMLX_DELAY_MS || "0", 10),
  };
  for (const arg of argv) {
    if (arg === "--no-auth") args.noAuth = true;
    else if (arg.startsWith("--port=")) args.port = Number.parseInt(arg.slice(7), 10);
    else if (arg.startsWith("--host=")) args.host = arg.slice(7);
    else if (arg.startsWith("--delay=")) args.delayMs = Number.parseInt(arg.slice(8), 10);
  }
  return args;
}

const config = parseArgs(process.argv.slice(2));
const handler = createMockHandler({ noAuth: config.noAuth, delayMs: config.delayMs });

const server = createServer((req, res) => {
  const startedAt = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - startedAt;
    console.log(`${req.method} ${req.url} -> ${res.statusCode} (${ms}ms)`);
  });
  handler(req, res).catch((err) => {
    console.error("Unhandled mock server error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ detail: "Mock server internal error" }));
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

server.listen(config.port, config.host, () => {
  console.log(`oMLX mock server listening on http://${config.host}:${config.port}`);
  console.log(`  Admin API key : ${MAIN_API_KEY}`);
  console.log(`  Sub API key   : ${SUB_API_KEY}`);
  console.log(`  Scenarios     : http://${config.host}:${config.port}/__mock/scenarios`);
});
