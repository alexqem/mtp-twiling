export const SERVER_DEFAULTS = {
  host: "127.0.0.1",
  port: 5210,
  publicDirName: "public",
  tokenFileName: ".tbank"
} as const;

export const API_ROUTES = {
  prefix: "/api/tbank/",
  status: "/api/tbank/status",
  restPrefix: "/api/tbank/rest/",
  ws: "/api/tbank/ws"
} as const;

export const TBANK_UPSTREAM = {
  restBase: "https://invest-public-api.tbank.ru/rest/tinkoff.public.invest.api.contract.v1.",
  streamUrl:
    "wss://invest-public-api.tbank.ru/ws/tinkoff.public.invest.api.contract.v1.MarketDataStreamService/MarketDataStream",
  allowedServices: new Set<string>(["MarketDataService", "InstrumentsService"]),
  methodPattern: /^[A-Za-z][A-Za-z0-9]{1,80}$/,
  tokenPattern: /^t\.[A-Za-z0-9_-]{40,240}$/,
  requestTimeoutMs: 25_000,
  maxBodyBytes: 256 * 1024,
  wsSubprotocol: "json",
  wsMaxQueuedMessages: 64,
  catalogCacheTtlMs: 10 * 60 * 1000
} as const;

export const CONTINUOUS_COFFEE = {
  uid: "00000000-0000-4000-8000-00000000c0fe",
  figi: "FUTKC1CONTINUOUS",
  ticker: "KC1!",
  name: "Кофе (склейка)",
  basicAsset: "Кофе",
  tickerPattern: /^KC[FGHJKMNQUVXZ]\d{1,2}$/i,
  searchPattern: /(?:kc1!?|coffee|кофе|^kc$)/i,
  currency: "usd",
  classCode: "SPBFUT",
  exchange: "forts_futures_weekend",
  earliestCandleIso: "2025-05-20T00:00:00Z"
} as const;

export const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "frame-src https://accounts.google.com/gsi/",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob: https://invest-brands.cdn-tinkoff.ru",
  "connect-src 'self' ws: wss: https://api.bybit.com wss://stream.bybit.com https://openapi.okx.com wss://ws.okx.com https://invest-public-api.tbank.ru wss://invest-public-api.tbank.ru https://accounts.google.com/gsi/ https://www.googleapis.com https://oauth.yandex.ru https://login.yandex.ru https://cloud-api.yandex.net https://*.dst.yandex.net https://*.disk.yandex.net https://downloader.dst.yandex.ru https://downloader.disk.yandex.ru https://*.storage.yandex.net",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Content-Security-Policy": CONTENT_SECURITY_POLICY
};

export const CACHE_CONTROL = {
  noStore: "no-store",
  noCache: "no-cache",
  immutableAsset: "public, max-age=31536000, immutable"
} as const;
