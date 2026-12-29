import { object } from "./types.js";
import { ServerClock } from "./server-clock.js";
import { assertBankRequest } from "./market-bank-cache.js";
import {
  isServerManagedToken,
  SERVER_AUTH,
  TBANK_ENDPOINTS,
  TBANK_LIMITS
} from "../config/constants.js";

interface TransportCallbacks {
  connecting: () => void;
  open: () => void;
  data: (message: Record<string, unknown>) => void;
  error: (message: string) => void;
}

function resolveProxyUrl(path: string): string {
  const relative = path.startsWith("/") ? path.slice(1) : path;
  if (typeof document !== "undefined" && document.baseURI) {
    return new URL(relative, document.baseURI).href;
  }
  return path;
}

function resolveProxyWsUrl(path: string): string {
  const url = new URL(resolveProxyUrl(path));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}

export async function runWithServerRetries(
  task: () => Promise<void>,
  isCurrent: () => boolean
): Promise<unknown> {
  for (const delayMs of [...SERVER_AUTH.retryDelaysMs, undefined]) {
    try {
      await task();
      return undefined;
    } catch (error) {
      if (!isCurrent()) return undefined;
      if (delayMs === undefined) return error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (!isCurrent()) return undefined;
    }
  }
  return undefined;
}

/** Queries the backend once at startup to check whether a server-managed T-Bank key is active. */
export async function checkServerBankAuth(signal?: AbortSignal): Promise<boolean> {
  if (typeof fetch !== "function" || typeof location === "undefined") return false;
  if (location.protocol !== "http:" && location.protocol !== "https:") return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(resolveProxyUrl(TBANK_ENDPOINTS.proxyStatusPath), {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(TBANK_LIMITS.wsConnectTimeoutMs)])
          : AbortSignal.timeout(TBANK_LIMITS.wsConnectTimeoutMs)
      });
      if (response.ok) {
        const payload: unknown = await response.json();
        return object(payload)?.configured === true;
      }
      if (response.status === 404) return false;
    } catch {
      if (signal?.aborted) return false;
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 600));
  }
  return false;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Отменено", "AbortError"));
      return;
    }
    const abort = () => {
      clearTimeout(id);
      reject(new DOMException("Отменено", "AbortError"));
    };
    const id = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export class BankError extends Error {
  constructor(
    message: string,
    public readonly code: string | number
  ) {
    super(message);
    this.name = "BankError";
  }
}

/** REST rate queue and reconnecting market-data WebSocket (direct or server-proxied). */
export class BankTransport {
  closed = false;
  private socket: WebSocket | null = null;
  private retry = 0;
  private requestQueue: Promise<void> = Promise.resolve();
  private nextRequest = 0;
  private lastMessage = 0;
  private connectDeadline = 0;
  private reconnectDeadline = 0;
  private terminalAuth = false;
  private generation = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private healthTimer: ReturnType<typeof setInterval> | undefined;
  private readonly lifetime = new AbortController();
  private readonly clock = new ServerClock();
  private readonly serverManaged: boolean;

  constructor(
    private readonly token: string,
    private readonly callbacks: TransportCallbacks
  ) {
    this.serverManaged = isServerManagedToken(token);
  }

  serverNow(): number {
    return this.clock.now(Date.now());
  }

  get clockOffset(): number | null {
    return this.clock.offset;
  }

  private restUrl(service: string, method: string): string {
    return this.serverManaged
      ? resolveProxyUrl(`${TBANK_ENDPOINTS.proxyRestPrefix}${service}/${method}`)
      : `${TBANK_ENDPOINTS.restBase}${service}/${method}`;
  }

  private restHeaders(): Record<string, string> {
    return this.serverManaged
      ? { "Content-Type": "application/json" }
      : { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" };
  }

  private openSocket(): WebSocket {
    return this.serverManaged
      ? new WebSocket(resolveProxyWsUrl(TBANK_ENDPOINTS.proxyWsPath), [
          TBANK_ENDPOINTS.wsSubprotocol
        ])
      : new WebSocket(TBANK_ENDPOINTS.streamUrl, [TBANK_ENDPOINTS.wsSubprotocol, this.token]);
  }

  request(
    service: string,
    method: string,
    body: object = {},
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    assertBankRequest(body);
    const requestSignal = signal
      ? AbortSignal.any([signal, this.lifetime.signal])
      : this.lifetime.signal;
    const run = async (): Promise<Record<string, unknown>> => {
      if (this.closed || requestSignal.aborted) throw new DOMException("Отключено", "AbortError");
      await delay(Math.max(0, this.nextRequest - Date.now()), requestSignal);
      this.nextRequest = Date.now() + TBANK_LIMITS.requestIntervalMs;
      for (let attempt = 0; attempt < TBANK_LIMITS.maxRetries; attempt++) {
        let response: Response;
        try {
          response = await fetch(this.restUrl(service, method), {
            method: "POST",
            mode: this.serverManaged ? "same-origin" : "cors",
            credentials: this.serverManaged ? "same-origin" : "omit",
            headers: this.restHeaders(),
            body: JSON.stringify(body),
            signal: AbortSignal.any([
              requestSignal,
              AbortSignal.timeout(TBANK_LIMITS.requestTimeoutMs)
            ]),
            redirect: "error"
          });
        } catch (error) {
          if (
            requestSignal.aborted ||
            (error instanceof DOMException &&
              (error.name === "AbortError" || error.name === "TimeoutError"))
          )
            throw error;
          throw new BankError(
            this.serverManaged
              ? "Не удалось связаться с сервером котировок Т‑Банка."
              : "Браузер не смог подключиться к Т‑Банку. Проверьте сеть и доверие сертификату банка.",
            "NETWORK"
          );
        }
        if (response.status === 429 && attempt < TBANK_LIMITS.maxRetries - 1) {
          const retryAfter = Number(
            response.headers.get("retry-after") || TBANK_LIMITS.defaultRetryAfterSec
          );
          await delay(
            Math.min(
              TBANK_LIMITS.maxRetryMs,
              (Number.isFinite(retryAfter) ? retryAfter : TBANK_LIMITS.defaultRetryAfterSec) *
                1000 *
                (attempt + 1)
            ),
            requestSignal
          );
          continue;
        }
        if (!response.ok) {
          const texts: Partial<Record<number, string>> = {
            400: "Банк отклонил параметры запроса.",
            401: "Токен недействителен или отозван.",
            403: "У ключа нет доступа к этим данным.",
            429: "Достигнут лимит запросов банка. Повторите позже."
          };
          throw new BankError(
            texts[response.status] ?? "Т‑Банк временно не отвечает.",
            response.status
          );
        }
        const value: unknown = await response.json();
        const result = object(value);
        if (!result) throw new BankError("Банк вернул некорректный ответ.", "RESPONSE");
        return result;
      }
      throw new BankError("Достигнут лимит запросов банка. Повторите позже.", 429);
    };
    const result = this.requestQueue.then(run, run);
    this.requestQueue = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  connect(): void {
    if (this.closed || this.terminalAuth || Date.now() < this.reconnectDeadline) return;
    this.clock.reset();
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.reconnectDeadline = 0;
    this.retireSocket();
    this.callbacks.connecting();
    if (this.closed || this.terminalAuth) return;
    let socket: WebSocket;
    try {
      socket = this.openSocket();
    } catch {
      this.scheduleReconnect(TBANK_LIMITS.wsReconnectBaseMs);
      return;
    }
    this.socket = socket;
    this.connectDeadline = Date.now() + TBANK_LIMITS.wsConnectTimeoutMs;
    let opened = false;
    socket.onopen = () => {
      if (this.closed || socket !== this.socket || opened) return;
      opened = true;
      this.lastMessage = Date.now();
      this.retry = 0;
      this.send({ ping: { time: new Date(this.lastMessage).toISOString() } });
      this.callbacks.open();
    };
    socket.onmessage = (event) => {
      if (this.closed || socket !== this.socket || typeof event.data !== "string") return;
      const receivedAt = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      const data = object(parsed);
      if (data) {
        this.lastMessage = receivedAt;
        this.clock.observe(object(data.ping)?.time, receivedAt);
        this.callbacks.data(data);
      }
    };
    socket.onerror = () => {
      if (socket === this.socket)
        this.callbacks.error("Поток банка временно недоступен. Переподключаемся…");
    };
    socket.onclose = (event) => {
      if (this.closed || socket !== this.socket) return;
      this.terminalAuth = event.code === TBANK_LIMITS.wsAuthCloseCode;
      this.retireSocket();
      if (!this.terminalAuth)
        this.scheduleReconnect(
          event.code === TBANK_LIMITS.wsRateLimitCloseCode
            ? TBANK_LIMITS.wsRateLimitMs
            : Math.min(
                TBANK_LIMITS.wsReconnectMaxMs,
                TBANK_LIMITS.wsReconnectBaseMs * 2 ** this.retry++
              ) +
                Math.random() * TBANK_LIMITS.wsReconnectJitterMs
        );
      this.callbacks.error(
        event.code === TBANK_LIMITS.wsAuthCloseCode
          ? "Токен недействителен или отозван."
          : "Поток прерван. Переподключаемся…"
      );
    };
    clearInterval(this.healthTimer);
    this.healthTimer = setInterval(() => this.wake(), TBANK_LIMITS.wsHealthIntervalMs);
  }

  wake(): void {
    if (this.closed || this.terminalAuth) return;
    const now = Date.now();
    if (now < this.reconnectDeadline) return;
    const socket = this.socket;
    if (socket?.readyState === 0 && now < this.connectDeadline) return;
    if (
      socket &&
      (socket.readyState === 1 || socket.readyState === 2) &&
      now - this.lastMessage < TBANK_LIMITS.wsStaleMs
    )
      return;
    this.connect();
  }

  private scheduleReconnect(delayMs: number): void {
    clearTimeout(this.reconnectTimer);
    const generation = this.generation;
    this.reconnectDeadline = Date.now() + delayMs;
    this.reconnectTimer = setTimeout(() => {
      if (this.closed || generation !== this.generation) return;
      this.reconnectDeadline = 0;
      this.connect();
    }, delayMs);
  }

  private retireSocket(): void {
    this.generation++;
    clearInterval(this.healthTimer);
    this.healthTimer = undefined;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close();
    } catch {
      /* The retired socket has no owner callbacks. */
    }
  }

  send(data: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(data));
  }

  close(): void {
    this.closed = true;
    this.clock.reset();
    this.lifetime.abort();
    clearTimeout(this.reconnectTimer);
    this.retireSocket();
  }
}
