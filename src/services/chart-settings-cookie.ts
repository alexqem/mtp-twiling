import { CHART_COOKIE } from "../config/constants.js";
import type { ProfilePreferences } from "../model/types.js";
import type { PanelPreferences } from "../screens/terminal/workspace-panel-preferences.js";

const COOKIE_PREF_KEYS = [
  "locale",
  "timeZone",
  "timeframe",
  "engine",
  "rangeDays",
  "favoriteIntervals",
  "indicators",
  "chartSettings",
  "rightPanelCollapsed",
  "rightPanelTab",
  "sidebarWidth",
  "rightDetailsHeightRatio"
] as const;

function hasCookieStore(): boolean {
  return typeof document !== "undefined" && typeof document.cookie === "string";
}

function cookieAttributes(maxAgeSec: number): string {
  const secure =
    typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  return `Path=${CHART_COOKIE.path}; Max-Age=${maxAgeSec}; SameSite=${CHART_COOKIE.sameSite}${secure}`;
}

function parseCookies(): Map<string, string> {
  const map = new Map<string, string>();
  if (!hasCookieStore() || !document.cookie) return map;
  for (const part of document.cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

function readChunkedCookie(prefix: string): string | null {
  if (!hasCookieStore()) return null;
  const cookies = parseCookies();
  const countRaw = cookies.get(`${prefix}_n`);
  if (!countRaw) return null;
  const count = Number(countRaw);
  if (!Number.isInteger(count) || count <= 0 || count > CHART_COOKIE.maxChunks) return null;
  let encoded = "";
  for (let i = 0; i < count; i++) {
    const chunk = cookies.get(`${prefix}_${i}`);
    if (chunk === undefined) return null;
    encoded += chunk;
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function writeChunkedCookie(prefix: string, rawJson: string): void {
  if (!hasCookieStore()) return;
  const encoded = encodeURIComponent(rawJson);
  const chunkSize = CHART_COOKIE.maxChunkBytes;
  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += chunkSize) {
    chunks.push(encoded.slice(i, i + chunkSize));
  }
  if (chunks.length > CHART_COOKIE.maxChunks) return;

  const existing = parseCookies();
  const prevCount = Number(existing.get(`${prefix}_n`) ?? 0);
  const attrs = cookieAttributes(CHART_COOKIE.maxAgeSec);
  const expireAttrs = cookieAttributes(0);

  for (let i = 0; i < chunks.length; i++) {
    document.cookie = `${prefix}_${i}=${chunks[i]}; ${attrs}`;
  }
  document.cookie = `${prefix}_n=${chunks.length}; ${attrs}`;
  for (let i = chunks.length; i < Math.min(prevCount, CHART_COOKIE.maxChunks); i++) {
    document.cookie = `${prefix}_${i}=; ${expireAttrs}`;
  }
}

function pickCookiePreferences(value: ProfilePreferences): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of COOKIE_PREF_KEYS) {
    const entry = value[key];
    if (entry !== undefined) result[key] = entry;
  }
  return result;
}

export function loadChartPreferencesCookie(): Partial<ProfilePreferences> | null {
  const raw = readChunkedCookie(CHART_COOKIE.preferencesPrefix);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveChartPreferencesCookie(value: ProfilePreferences): void {
  try {
    writeChunkedCookie(CHART_COOKIE.preferencesPrefix, JSON.stringify(pickCookiePreferences(value)));
  } catch {
    /* Ignore when cookies are blocked by browser policy. */
  }
}

export function loadPanelPreferencesCookie(slot: number): Partial<PanelPreferences> | null {
  const raw = readChunkedCookie(`${CHART_COOKIE.panelPrefix}_${slot}`);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function savePanelPreferencesCookie(slot: number, value: PanelPreferences): void {
  try {
    const compact: Partial<PanelPreferences> = {
      timeframe: value.timeframe,
      rangeDays: value.rangeDays,
      engine: value.engine,
      indicators: value.indicators,
      chartSettings: value.chartSettings,
      ...(value.favoriteIntervals && { favoriteIntervals: value.favoriteIntervals })
    };
    writeChunkedCookie(`${CHART_COOKIE.panelPrefix}_${slot}`, JSON.stringify(compact));
  } catch {
    /* Ignore when cookies are blocked by browser policy. */
  }
}
