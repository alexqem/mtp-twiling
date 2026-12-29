import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_ROUTES, SECURITY_HEADERS, SERVER_DEFAULTS, TBANK_UPSTREAM } from "./constants.ts";
import { loadServerToken } from "./token.ts";
import {
  createTBankWebSocketHandler,
  handleTBankRest,
  handleTBankStatus,
  warmUpTBankCache,
  type ProxySocketData
} from "./tbank-proxy.ts";
import { handleStaticRequest } from "./static.ts";

function resolveRootDir(): string {
  const envRoot = process.env.APP_ROOT?.trim();
  if (envRoot) return resolve(envRoot);
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const parentDir = dirname(scriptDir);
  return existsSync(join(parentDir, SERVER_DEFAULTS.publicDirName)) ? parentDir : process.cwd();
}

const rootDir = resolveRootDir();
const publicDir = join(rootDir, SERVER_DEFAULTS.publicDirName);
const host = process.env.HOST?.trim() || SERVER_DEFAULTS.host;
const port = Number(process.env.PORT || SERVER_DEFAULTS.port);
const basePath = (process.env.BASE_PATH || "").replace(/\/$/, "");
const tbankToken = loadServerToken(rootDir);
warmUpTBankCache(tbankToken);

function stripBasePath(pathname: string): string {
  if (basePath && pathname.startsWith(`${basePath}/`)) {
    return pathname.slice(basePath.length);
  }
  return pathname;
}

const server = Bun.serve<ProxySocketData>({
  hostname: host,
  port,
  fetch(request, bunServer) {
    const pathname = new URL(request.url).pathname;
    const routePath = stripBasePath(pathname);

    if (routePath === API_ROUTES.ws) {
      const requestedProtocols = request.headers.get("sec-websocket-protocol") ?? "";
      const upgradeHeaders: Record<string, string> = requestedProtocols
        .split(",")
        .map((part) => part.trim())
        .includes(TBANK_UPSTREAM.wsSubprotocol)
        ? { "Sec-WebSocket-Protocol": TBANK_UPSTREAM.wsSubprotocol }
        : {};
      const upgraded = bunServer.upgrade(request, {
        headers: upgradeHeaders,
        data: {
          upstream: null,
          queue: [],
          closed: false,
          frontUid: null,
          tracks: { price: false, candle: false }
        }
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400, headers: SECURITY_HEADERS });
    }

    if (routePath === API_ROUTES.status) {
      return handleTBankStatus(tbankToken);
    }

    if (routePath.startsWith(API_ROUTES.restPrefix)) {
      return handleTBankRest(request, routePath, tbankToken);
    }

    return handleStaticRequest(request, pathname, publicDir, basePath);
  },
  websocket: createTBankWebSocketHandler(tbankToken)
});

console.log(
  `MTP Terminal: http://${server.hostname}:${server.port}${basePath}/ · T-Bank proxy: ${tbankToken ? "configured" : "not configured"}`
);

function shutdown(): void {
  void server.stop(true);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
