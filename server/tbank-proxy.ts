import type { ServerWebSocket, WebSocketHandler } from "bun";
import { API_ROUTES, CACHE_CONTROL, SECURITY_HEADERS, TBANK_UPSTREAM } from "./constants.ts";

export interface ProxySocketData {
  upstream: WebSocket | null;
  queue: string[];
  closed: boolean;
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

export function handleTBankStatus(token: string | null): Response {
  return jsonResponse({ configured: Boolean(token) });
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

  const upstreamUrl = `${TBANK_UPSTREAM.restBase}${service}/${method}`;
  try {
    const upstream = await fetch(upstreamUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: bodyText || "{}",
      signal: AbortSignal.timeout(TBANK_UPSTREAM.requestTimeoutMs)
    });

    const responseBody = await upstream.text();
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
        for (const payload of pending) upstream.send(payload);
      };

      upstream.onmessage = (event) => {
        if (client.data.closed || typeof event.data !== "string") return;
        client.send(event.data);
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
    },

    message(client: ServerWebSocket<ProxySocketData>, message: string | Buffer) {
      const payload = typeof message === "string" ? message : message.toString("utf8");
      const upstream = client.data.upstream;
      if (upstream?.readyState === WebSocket.OPEN) {
        upstream.send(payload);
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
