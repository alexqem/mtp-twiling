import type { ChartSettings, IndicatorFlags, Timeframe } from "../model/types.js";

export const APP_BRAND = {
  name: "MTP Terminal",
  titleRu: "MTP Terminal — графики и котировки",
  titleEn: "MTP Terminal — charts and quotes",
  repoUrl: "https://github.com/alexqem/mtp-twiling",
  upstreamRepoUrl: "https://github.com/twilingway/mtp-twiling"
} as const;

export const SERVER_AUTH = {
  tokenSentinel: "__server_managed__",
  accountName: "T-Bank",
  ownerKey: "server-tbank",
  retryDelaysMs: [1500, 3000, 6000]
} as const;

export const TBANK_ENDPOINTS = {
  restBase: "https://invest-public-api.tbank.ru/rest/tinkoff.public.invest.api.contract.v1.",
  streamUrl:
    "wss://invest-public-api.tbank.ru/ws/tinkoff.public.invest.api.contract.v1.MarketDataStreamService/MarketDataStream",
  proxyStatusPath: "/api/tbank/status",
  proxyRestPrefix: "/api/tbank/rest/",
  proxyWsPath: "/api/tbank/ws",
  wsSubprotocol: "json"
} as const;

export const TBANK_LIMITS = {
  requestIntervalMs: 200,
  requestTimeoutMs: 20_000,
  maxRetries: 3,
  defaultRetryAfterSec: 5,
  maxRetryMs: 60_000,
  wsConnectTimeoutMs: 10_000,
  wsHealthIntervalMs: 15_000,
  wsStaleMs: 45_000,
  wsRateLimitMs: 60_000,
  wsReconnectBaseMs: 1_000,
  wsReconnectMaxMs: 30_000,
  wsReconnectJitterMs: 500,
  wsAuthCloseCode: 4016,
  wsRateLimitCloseCode: 4008
} as const;

export const CHART_COOKIE = {
  preferencesPrefix: "mtp_chart_prefs",
  panelPrefix: "mtp_panel_prefs",
  maxChunkBytes: 3400,
  maxChunks: 8,
  maxAgeSec: 31_536_000,
  path: "/",
  sameSite: "Lax"
} as const;

export const DEFAULT_MTP_FLAGS = {
  mtp160: false,
  mtp440: false,
  mtp640: false,
  mtpAll: true
} as const;

export const DEFAULT_INDICATOR_FLAGS: IndicatorFlags = {
  ma: false,
  ema: false,
  volume: true,
  ...DEFAULT_MTP_FLAGS
};

export const DEFAULT_CHART_APPEARANCE: ChartSettings = {
  grid: true,
  upColor: "#53b987",
  downColor: "#eb4d5c",
  wickUpColor: "#336854",
  wickDownColor: "#7f323f",
  borderUpColor: "#53b987",
  borderDownColor: "#eb4d5c",
  borderVisible: true,
  bodyVisible: true,
  wickVisible: true,
  candlePaletteVersion: 1,
  scaleFontSize: 11,
  showLegend: true,
  priceLine: true,
  showCandleCountdown: true
};

export const DEFAULT_TERMINAL_CONFIG = {
  locale: "ru" as const,
  timeZone: "Europe/Moscow",
  rightPanelCollapsed: false,
  rightPanelTab: "watchlist" as const,
  symbol: "KC1!",
  timeframe: "1d" as Timeframe,
  engine: "tradingview" as const,
  rangeDays: 365
} as const;

export function isServerManagedToken(token: string | null | undefined): boolean {
  return token === SERVER_AUTH.tokenSentinel;
}

/** Ensures MTP lines are enabled by default unless the user explicitly configured MTP flags. */
export function resolveIndicatorFlags(saved?: Partial<IndicatorFlags>): IndicatorFlags {
  if (!saved) return { ...DEFAULT_INDICATOR_FLAGS };
  const hasExplicitMtp =
    saved.mtpAll !== undefined ||
    saved.mtp160 !== undefined ||
    saved.mtp440 !== undefined ||
    saved.mtp640 !== undefined;
  if (!hasExplicitMtp) {
    return {
      ...DEFAULT_INDICATOR_FLAGS,
      ...saved,
      ...DEFAULT_MTP_FLAGS
    };
  }
  if (saved.mtpAll) {
    return {
      ...DEFAULT_INDICATOR_FLAGS,
      ...saved,
      mtp160: false,
      mtp440: false,
      mtp640: false,
      mtpAll: true
    };
  }
  return {
    ma: saved.ma ?? DEFAULT_INDICATOR_FLAGS.ma,
    ema: saved.ema ?? DEFAULT_INDICATOR_FLAGS.ema,
    volume: saved.volume ?? DEFAULT_INDICATOR_FLAGS.volume,
    mtp160: saved.mtp160 ?? false,
    mtp440: saved.mtp440 ?? false,
    mtp640: saved.mtp640 ?? false,
    mtpAll: false
  };
}
