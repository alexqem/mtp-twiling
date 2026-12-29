import type { ServerWebSocket, WebSocketHandler } from "bun";
import { API_ROUTES, CACHE_CONTROL, SECURITY_HEADERS, TBANK_UPSTREAM } from "./constants.ts";
import {
  cloneContinuousQuotes,
  fetchContinuousCoffeeCandles,
  getContinuousCoffeeState,
  injectContinuousIntoFindPayload,
  injectContinuousIntoFuturesPayload,
  isContinuousCoffeeId,
  rewriteRestRequestIds,
  rewriteWsClientPayload,
  rewriteWsUpstreamPayload
} from "./continuous-futures.ts";

export interface ProxySocketData {
  upstream: WebSocket | null;
  queue: string[];
  closed: boolean;
  frontUid: string | null;
  tracks: { price: boolean; candle: boolean };
}

const CACHEABLE_CATALOG_METHODS = new Set(["Shares", "Futures", "Indicatives", "Currencies"]);
const CATALOG_INSTRUMENT_FIELDS = [
  "ticker",
  "name",
  "uid",
  "instrumentUid",
  "figi",
  "classCode",
  "exchange",
  "realExchange",
  "currency",
  "expirationDate",
  "first1minCandleDate",
  "first1dayCandleDate",
  "firstTradeDate",
  "instrumentType",
  "instrumentKind",
  "minPriceIncrement"
] as const;
const BRAND_FIELDS = ["logoName", "logoBaseColor", "textColor"] as const;
const catalogCache = new Map<string, { body: string; at: number }>();

function compactCatalogPayload(payload: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(payload.instruments)) return payload;
  const compact: Record<string, unknown>[] = [];
  for (const item of payload.instruments) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const entry: Record<string, unknown> = {};
    for (const key of CATALOG_INSTRUMENT_FIELDS) {
      if (raw[key] !== undefined) entry[key] = raw[key];
    }
    const brand = raw.brand;
    if (brand && typeof brand === "object" && !Array.isArray(brand)) {
      const compactBrand: Record<string, unknown> = {};
      for (const bKey of BRAND_FIELDS) {
        const val = (brand as Record<string, unknown>)[bKey];
        if (val !== undefined) compactBrand[bKey] = val;
      }
      entry.brand = compactBrand;
    }
    compact.push(entry);
  }
  return { instruments: compact };
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": CACHE_CONTROL.noStore,
      ...extraHeaders
    }
  });
}

function parseJsonObject(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function handleTBankStatus(token: string | null): Response {
  return jsonResponse({ configured: Boolean(token) });
}

export function warmUpTBankCache(token: string | null): void {
  if (!token) return;
  const warmupCalls: [string, Record<string, unknown>][] = [
    ["Futures", { instrumentStatus: "INSTRUMENT_STATUS_BASE" }],
    ["Indicatives", {}],
    ["Currencies", { instrumentStatus: "INSTRUMENT_STATUS_ALL" }],
    ["Shares", { instrumentStatus: "INSTRUMENT_STATUS_ALL" }]
  ];
  void (async () => {
    await getContinuousCoffeeState(token).catch(() => undefined);
    for (const [method, body] of warmupCalls) {
      const req = new Request(`http://localhost${API_ROUTES.restPrefix}InstrumentsService/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      await handleTBankRest(req, `${API_ROUTES.restPrefix}InstrumentsService/${method}`, token).catch(
        () => undefined
      );
    }
  })();
}

export async function handleTBankRest(
  request: Request,
  pathname: string,
  token: string | null
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "POST" });
  }
  if (!token) {
    return jsonResponse({ error: "T-Bank server token is not configured" }, 503);
  }

  const tail = pathname.slice(API_ROUTES.restPrefix.length);
  const parts = tail.split("/");
  if (parts.length !== 2) {
    return jsonResponse({ error: "Invalid T-Bank REST path" }, 400);
  }
  const [service, method] = parts;
  if (
    !service ||
    !method ||
    !TBANK_UPSTREAM.allowedServices.has(service) ||
    !TBANK_UPSTREAM.methodPattern.test(method)
  ) {
    return jsonResponse({ error: "Disallowed T-Bank service or method" }, 403);
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > TBANK_UPSTREAM.maxBodyBytes) {
    return jsonResponse({ error: "Payload too large" }, 413);
  }

  const bodyText = await request.text();
  if (Buffer.byteLength(bodyText, "utf8") > TBANK_UPSTREAM.maxBodyBytes) {
    return jsonResponse({ error: "Payload too large" }, 413);
  }

  const bodyObj = parseJsonObject(bodyText);

  if (service === "InstrumentsService" && CACHEABLE_CATALOG_METHODS.has(method)) {
    const cacheKey = `${method}:${bodyText}`;
    const hit = catalogCache.get(cacheKey);
    if (hit && Date.now() - hit.at < TBANK_UPSTREAM.catalogCacheTtlMs) {
      return new Response(hit.body, {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": CACHE_CONTROL.noStore
        }
      });
    }
  }

  if (service === "InstrumentsService" && method === "GetInstrumentBy") {
    if (isContinuousCoffeeId(bodyObj.id)) {
      const state = await getContinuousCoffeeState(token);
      if (state) return jsonResponse({ instrument: state.syntheticInstrument });
    }
  }

  if (service === "MarketDataService" && method === "GetCandles") {
    if (isContinuousCoffeeId(bodyObj.instrumentId)) {
      try {
        const stitched = await fetchContinuousCoffeeCandles(bodyObj, token);
        return jsonResponse(stitched);
      } catch {
        return jsonResponse({ error: "Upstream T-Bank continuous candles failed" }, 502);
      }
    }
  }

  let outgoingBody = bodyText || "{}";
  let continuousQuoteKey: "lastPrices" | "closePrices" | null = null;
  let frontUid: string | null = null;

  if (
    service === "MarketDataService" &&
    (method === "GetLastPrices" || method === "GetClosePrices")
  ) {
    const state = await getContinuousCoffeeState(token);
    if (state) {
      const { rewritten, hadContinuous } = rewriteRestRequestIds(bodyObj, state.front.uid);
      if (hadContinuous) {
        outgoingBody = JSON.stringify(rewritten);
        frontUid = state.front.uid;
        continuousQuoteKey = method === "GetLastPrices" ? "lastPrices" : "closePrices";
      }
    }
  }

  const upstreamUrl = `${TBANK_UPSTREAM.restBase}${service}/${method}`;
  try {
    const upstream = await fetch(upstreamUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: outgoingBody,
      signal: AbortSignal.timeout(TBANK_UPSTREAM.requestTimeoutMs)
    });

    let responseBody = await upstream.text();
    if (upstream.ok) {
      if (service === "InstrumentsService" && method === "Futures") {
        const state = await getContinuousCoffeeState(token);
        const enriched = injectContinuousIntoFuturesPayload(parseJsonObject(responseBody), state);
        responseBody = JSON.stringify(compactCatalogPayload(enriched));
      } else if (service === "InstrumentsService" && CACHEABLE_CATALOG_METHODS.has(method)) {
        responseBody = JSON.stringify(compactCatalogPayload(parseJsonObject(responseBody)));
      } else if (service === "InstrumentsService" && method === "FindInstrument") {
        const state = await getContinuousCoffeeState(token);
        const query = typeof bodyObj.query === "string" ? bodyObj.query : "";
        const enriched = injectContinuousIntoFindPayload(query, parseJsonObject(responseBody), state);
        responseBody = JSON.stringify(enriched);
      } else if (continuousQuoteKey && frontUid) {
        const enriched = cloneContinuousQuotes(
          parseJsonObject(responseBody),
          frontUid,
          continuousQuoteKey
        );
        responseBody = JSON.stringify(enriched);
      }

      if (service === "InstrumentsService" && CACHEABLE_CATALOG_METHODS.has(method)) {
        catalogCache.set(`${method}:${bodyText}`, { body: responseBody, at: Date.now() });
      }
    }

    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": CACHE_CONTROL.noStore
    };
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) headers["Retry-After"] = retryAfter;

    return new Response(responseBody, { status: upstream.status, headers });
  } catch {
    return jsonResponse({ error: "Upstream T-Bank REST request failed" }, 502);
  }
}

function closeSafe(socket: WebSocket | null, code?: number, reason?: string): void {
  if (!socket) return;
  try {
    if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
      socket.close(code, reason);
    }
  } catch {
    /* Ignore already-closing sockets. */
  }
}

export function createTBankWebSocketHandler(
  token: string | null
): WebSocketHandler<ProxySocketData> {
  return {
    open(client: ServerWebSocket<ProxySocketData>) {
      if (!token) {
        client.close(1011, "Server token not configured");
        return;
      }

      void getContinuousCoffeeState(token)
        .then((state) => {
          if (client.data.closed) return;
          client.data.frontUid = state?.front.uid ?? null;

          const upstream = new WebSocket(TBANK_UPSTREAM.streamUrl, [
            TBANK_UPSTREAM.wsSubprotocol,
            token
          ]);
          client.data.upstream = upstream;

          upstream.onopen = () => {
            if (client.data.closed) {
              closeSafe(upstream, 1000);
              return;
            }
            const pending = client.data.queue.splice(0);
            for (const payload of pending) {
              const out = client.data.frontUid
                ? rewriteWsClientPayload(payload, client.data.frontUid, client.data.tracks)
                : payload;
              upstream.send(out);
            }
          };

          upstream.onmessage = (event) => {
            if (client.data.closed || typeof event.data !== "string") return;
            const frames = client.data.frontUid
              ? rewriteWsUpstreamPayload(event.data, client.data.frontUid, client.data.tracks)
              : [event.data];
            for (const frame of frames) client.send(frame);
          };

          upstream.onerror = () => {
            if (!client.data.closed) client.close(1011, "Upstream error");
          };

          upstream.onclose = (event) => {
            client.data.upstream = null;
            if (client.data.closed) return;
            const code =
              event.code >= 1000 && event.code <= 4999 && event.code !== 1005 && event.code !== 1006
                ? event.code
                : 1000;
            client.close(code, event.reason);
          };
        })
        .catch(() => {
          if (!client.data.closed) client.close(1011, "Upstream initialization failed");
        });
    },

    message(client: ServerWebSocket<ProxySocketData>, message: string | Buffer) {
      const payload = typeof message === "string" ? message : message.toString("utf8");
      const upstream = client.data.upstream;
      if (upstream?.readyState === WebSocket.OPEN) {
        const out = client.data.frontUid
          ? rewriteWsClientPayload(payload, client.data.frontUid, client.data.tracks)
          : payload;
        upstream.send(out);
        return;
      }
      if (client.data.queue.length < TBANK_UPSTREAM.wsMaxQueuedMessages) {
        client.data.queue.push(payload);
      }
    },

    close(client: ServerWebSocket<ProxySocketData>) {
      client.data.closed = true;
      client.data.queue.length = 0;
      const upstream = client.data.upstream;
      client.data.upstream = null;
      closeSafe(upstream, 1000);
    }
  };
}
