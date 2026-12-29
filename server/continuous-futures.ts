import { CONTINUOUS_COFFEE, TBANK_UPSTREAM } from "./constants.ts";

interface FutureContract {
  uid: string;
  ticker: string;
  name: string;
  expirationMs: number;
  raw: Record<string, unknown>;
}

interface ContinuousSegment {
  contract: FutureContract;
  fromMs: number;
  toMs: number;
}

interface ContinuousState {
  loadedAt: number;
  front: FutureContract;
  segments: ContinuousSegment[];
  syntheticInstrument: Record<string, unknown>;
}

let cachedState: ContinuousState | null = null;
let inflightState: Promise<ContinuousState | null> | null = null;

async function fetchUpstreamJson(
  service: string,
  method: string,
  body: Record<string, unknown>,
  token: string
): Promise<Record<string, unknown>> {
  const response = await fetch(`${TBANK_UPSTREAM.restBase}${service}/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TBANK_UPSTREAM.requestTimeoutMs)
  });
  if (!response.ok) throw new Error(`T-Bank ${service}/${method} failed (${response.status})`);
  return (await response.json()) as Record<string, unknown>;
}

function buildContinuousState(instruments: unknown[], nowMs: number): ContinuousState | null {
  const contracts: FutureContract[] = [];
  for (const item of instruments) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const ticker = typeof raw.ticker === "string" ? raw.ticker : "";
    const uid = typeof raw.uid === "string" ? raw.uid : "";
    const expStr = typeof raw.expirationDate === "string" ? raw.expirationDate : "";
    const expirationMs = Date.parse(expStr);
    if (!uid || !CONTINUOUS_COFFEE.tickerPattern.test(ticker) || !Number.isFinite(expirationMs)) {
      continue;
    }
    contracts.push({
      uid,
      ticker,
      name: typeof raw.name === "string" ? raw.name : ticker,
      expirationMs,
      raw
    });
  }

  contracts.sort((a, b) => a.expirationMs - b.expirationMs);
  if (!contracts.length) return null;

  const frontIndex = contracts.findIndex((c) => c.expirationMs > nowMs);
  const activeIndex = frontIndex >= 0 ? frontIndex : contracts.length - 1;
  const front = contracts[activeIndex]!;
  const chain = contracts.slice(0, activeIndex + 1);

  const segments: ContinuousSegment[] = chain.map((contract, index) => ({
    contract,
    fromMs: index === 0 ? 0 : chain[index - 1]!.expirationMs,
    toMs: index === chain.length - 1 ? Number.POSITIVE_INFINITY : contract.expirationMs
  }));

  const earliestDay = [
    CONTINUOUS_COFFEE.earliestCandleIso,
    ...chain
      .map((c) => (typeof c.raw.first1dayCandleDate === "string" ? c.raw.first1dayCandleDate : ""))
      .filter(Boolean)
  ].sort()[0]!;
  const earliestMin = [
    CONTINUOUS_COFFEE.earliestCandleIso,
    ...chain
      .map((c) => (typeof c.raw.first1minCandleDate === "string" ? c.raw.first1minCandleDate : ""))
      .filter(Boolean)
  ].sort()[0]!;

  const syntheticInstrument: Record<string, unknown> = {
    ...front.raw,
    uid: CONTINUOUS_COFFEE.uid,
    instrumentUid: CONTINUOUS_COFFEE.uid,
    figi: CONTINUOUS_COFFEE.figi,
    ticker: CONTINUOUS_COFFEE.ticker,
    name: `${CONTINUOUS_COFFEE.name} · ${front.ticker}`,
    basicAsset: CONTINUOUS_COFFEE.basicAsset,
    currency: typeof front.raw.currency === "string" ? front.raw.currency : CONTINUOUS_COFFEE.currency,
    classCode:
      typeof front.raw.classCode === "string" ? front.raw.classCode : CONTINUOUS_COFFEE.classCode,
    exchange:
      typeof front.raw.exchange === "string" ? front.raw.exchange : CONTINUOUS_COFFEE.exchange,
    first1dayCandleDate: earliestDay,
    first1minCandleDate: earliestMin,
    firstTradeDate: earliestDay
  };

  return { loadedAt: nowMs, front, segments, syntheticInstrument };
}

export async function getContinuousCoffeeState(token: string): Promise<ContinuousState | null> {
  const now = Date.now();
  if (cachedState && now - cachedState.loadedAt < TBANK_UPSTREAM.catalogCacheTtlMs) {
    return cachedState;
  }
  if (!inflightState) {
    inflightState = fetchUpstreamJson(
      "InstrumentsService",
      "Futures",
      { instrumentStatus: "INSTRUMENT_STATUS_ALL" },
      token
    )
      .then((data) => {
        const list = Array.isArray(data.instruments) ? data.instruments : [];
        const next = buildContinuousState(list, Date.now());
        if (next) cachedState = next;
        return next;
      })
      .catch(() => cachedState)
      .finally(() => {
        inflightState = null;
      });
  }
  return inflightState;
}

export function isContinuousCoffeeId(id: unknown): boolean {
  return id === CONTINUOUS_COFFEE.uid || id === CONTINUOUS_COFFEE.ticker;
}

export async function fetchContinuousCoffeeCandles(
  body: Record<string, unknown>,
  token: string
): Promise<Record<string, unknown>> {
  const state = await getContinuousCoffeeState(token);
  if (!state) return { candles: [] };

  const fromMs = typeof body.from === "string" ? Date.parse(body.from) : NaN;
  const toMs = typeof body.to === "string" ? Date.parse(body.to) : NaN;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    return { candles: [] };
  }

  const overlapping = state.segments.filter(
    (segment) => segment.toMs > fromMs && segment.fromMs < toMs
  );
  if (!overlapping.length) return { candles: [] };

  const byTime = new Map<string, Record<string, unknown>>();
  for (const segment of overlapping) {
    const segFrom = Math.max(fromMs, segment.fromMs);
    const segTo = Math.min(toMs, segment.toMs);
    if (segTo <= segFrom) continue;
    try {
      const result = await fetchUpstreamJson(
        "MarketDataService",
        "GetCandles",
        {
          ...body,
          instrumentId: segment.contract.uid,
          from: new Date(segFrom).toISOString(),
          to: new Date(segTo).toISOString()
        },
        token
      );
      const candles = Array.isArray(result.candles) ? result.candles : [];
      for (const candle of candles) {
        if (!candle || typeof candle !== "object" || Array.isArray(candle)) continue;
        const record = candle as Record<string, unknown>;
        const time = typeof record.time === "string" ? record.time : "";
        if (!time) continue;
        const ts = Date.parse(time);
        if (ts >= segFrom && ts <= segTo) {
          byTime.set(time, record);
        }
      }
    } catch {
      /* Continue stitching remaining segments if an expired contract lacks intraday bars. */
    }
  }

  const merged = [...byTime.entries()]
    .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]))
    .map(([, record]) => record);

  return { candles: merged };
}

export function injectContinuousIntoFuturesPayload(
  payload: Record<string, unknown>,
  state: ContinuousState | null
): Record<string, unknown> {
  if (!state || !Array.isArray(payload.instruments)) return payload;
  const filtered = payload.instruments.filter(
    (item) =>
      !(
        item &&
        typeof item === "object" &&
        (item as Record<string, unknown>).uid === CONTINUOUS_COFFEE.uid
      )
  );
  return {
    ...payload,
    instruments: [state.syntheticInstrument, ...filtered]
  };
}

export function injectContinuousIntoFindPayload(
  query: string,
  payload: Record<string, unknown>,
  state: ContinuousState | null
): Record<string, unknown> {
  if (!state || !CONTINUOUS_COFFEE.searchPattern.test(query.trim())) return payload;
  const existing = Array.isArray(payload.instruments) ? payload.instruments : [];
  const summary = {
    uid: CONTINUOUS_COFFEE.uid,
    figi: CONTINUOUS_COFFEE.figi,
    ticker: CONTINUOUS_COFFEE.ticker,
    name: state.syntheticInstrument.name,
    classCode: state.syntheticInstrument.classCode,
    instrumentType: "futures",
    instrumentKind: "INSTRUMENT_TYPE_FUTURES",
    apiTradeAvailableFlag: true
  };
  return {
    ...payload,
    instruments: [summary, ...existing]
  };
}

export function rewriteRestRequestIds(
  body: Record<string, unknown>,
  frontUid: string
): { rewritten: Record<string, unknown>; hadContinuous: boolean } {
  let hadContinuous = false;
  if (Array.isArray(body.instrumentId)) {
    const ids = body.instrumentId.map((id) => {
      if (isContinuousCoffeeId(id)) {
        hadContinuous = true;
        return frontUid;
      }
      return id;
    });
    return { rewritten: { ...body, instrumentId: [...new Set(ids)] }, hadContinuous };
  }
  if (Array.isArray(body.instruments)) {
    const list = body.instruments.map((entry) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const rec = entry as Record<string, unknown>;
        if (isContinuousCoffeeId(rec.instrumentId)) {
          hadContinuous = true;
          return { ...rec, instrumentId: frontUid };
        }
      }
      return entry;
    });
    return { rewritten: { ...body, instruments: list }, hadContinuous };
  }
  return { rewritten: body, hadContinuous };
}

export function cloneContinuousQuotes(
  payload: Record<string, unknown>,
  frontUid: string,
  listKey: "lastPrices" | "closePrices"
): Record<string, unknown> {
  const items = Array.isArray(payload[listKey]) ? payload[listKey] : null;
  if (!items) return payload;
  const additions: unknown[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (record.instrumentUid === frontUid) {
      additions.push({
        ...record,
        instrumentUid: CONTINUOUS_COFFEE.uid,
        figi: CONTINUOUS_COFFEE.figi
      });
    }
  }
  return additions.length ? { ...payload, [listKey]: [...items, ...additions] } : payload;
}

export function rewriteWsClientPayload(
  raw: string,
  frontUid: string,
  tracks: { price: boolean; candle: boolean }
): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return raw;
  const msg = parsed as Record<string, unknown>;
  let changed = false;

  const rewriteSub = (key: "subscribeLastPriceRequest" | "subscribeCandlesRequest") => {
    const req = msg[key];
    if (!req || typeof req !== "object" || Array.isArray(req)) return;
    const sub = req as Record<string, unknown>;
    const action = sub.subscriptionAction;
    if (!Array.isArray(sub.instruments)) return;
    sub.instruments = sub.instruments.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const entry = item as Record<string, unknown>;
      if (isContinuousCoffeeId(entry.instrumentId)) {
        changed = true;
        if (key === "subscribeLastPriceRequest") {
          tracks.price = action !== "SUBSCRIPTION_ACTION_UNSUBSCRIBE";
        } else {
          tracks.candle = action !== "SUBSCRIPTION_ACTION_UNSUBSCRIBE";
        }
        return { ...entry, instrumentId: frontUid };
      }
      return item;
    });
  };

  rewriteSub("subscribeLastPriceRequest");
  rewriteSub("subscribeCandlesRequest");
  return changed ? JSON.stringify(msg) : raw;
}

export function rewriteWsUpstreamPayload(
  raw: string,
  frontUid: string,
  tracks: { price: boolean; candle: boolean }
): string[] {
  if (!tracks.price && !tracks.candle) return [raw];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [raw];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [raw];
  const msg = parsed as Record<string, unknown>;
  const outputs: string[] = [raw];

  const lastPrice = msg.lastPrice as Record<string, unknown> | undefined;
  if (tracks.price && lastPrice && lastPrice.instrumentUid === frontUid) {
    outputs.push(
      JSON.stringify({
        ...msg,
        lastPrice: {
          ...lastPrice,
          instrumentUid: CONTINUOUS_COFFEE.uid,
          figi: CONTINUOUS_COFFEE.figi
        }
      })
    );
  }

  const candle = msg.candle as Record<string, unknown> | undefined;
  if (tracks.candle && candle && candle.instrumentUid === frontUid) {
    outputs.push(
      JSON.stringify({
        ...msg,
        candle: {
          ...candle,
          instrumentUid: CONTINUOUS_COFFEE.uid,
          figi: CONTINUOUS_COFFEE.figi
        }
      })
    );
  }

  const lpResp = msg.subscribeLastPriceResponse as Record<string, unknown> | undefined;
  if (tracks.price && lpResp && Array.isArray(lpResp.lastPriceSubscriptions)) {
    const hasFront = lpResp.lastPriceSubscriptions.some(
      (s) => s && typeof s === "object" && (s as Record<string, unknown>).instrumentUid === frontUid
    );
    if (hasFront) {
      const cloned = lpResp.lastPriceSubscriptions.map((s) =>
        s && typeof s === "object" && (s as Record<string, unknown>).instrumentUid === frontUid
          ? { ...(s as Record<string, unknown>), instrumentUid: CONTINUOUS_COFFEE.uid }
          : s
      );
      return [
        JSON.stringify({
          ...msg,
          subscribeLastPriceResponse: { ...lpResp, lastPriceSubscriptions: cloned }
        })
      ];
    }
  }

  const candleResp = msg.subscribeCandlesResponse as Record<string, unknown> | undefined;
  if (tracks.candle && candleResp && Array.isArray(candleResp.candlesSubscriptions)) {
    const hasFront = candleResp.candlesSubscriptions.some(
      (s) => s && typeof s === "object" && (s as Record<string, unknown>).instrumentUid === frontUid
    );
    if (hasFront) {
      const cloned = candleResp.candlesSubscriptions.map((s) =>
        s && typeof s === "object" && (s as Record<string, unknown>).instrumentUid === frontUid
          ? { ...(s as Record<string, unknown>), instrumentUid: CONTINUOUS_COFFEE.uid }
          : s
      );
      return [
        JSON.stringify({
          ...msg,
          subscribeCandlesResponse: { ...candleResp, candlesSubscriptions: cloned }
        })
      ];
    }
  }

  return outputs;
}
