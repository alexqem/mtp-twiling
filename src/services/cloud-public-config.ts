/** Public OAuth values supplied by build/dev ENV; a client secret never belongs here. */
declare const __MTP_YANDEX_CLIENT_ID__: string | undefined;
declare const __MTP_YANDEX_REDIRECT_URI__: string | undefined;
const YANDEX_PUBLIC_CLIENT_ID =
  typeof __MTP_YANDEX_CLIENT_ID__ === "undefined" ? undefined : __MTP_YANDEX_CLIENT_ID__;

export function yandexPublicConfig(): { clientId: string; redirectUri: string } | undefined {
  if (!YANDEX_PUBLIC_CLIENT_ID || !/^[a-f0-9]{32}$/.test(YANDEX_PUBLIC_CLIENT_ID)) return undefined;
  const redirectUri =
    typeof __MTP_YANDEX_REDIRECT_URI__ === "undefined" || !__MTP_YANDEX_REDIRECT_URI__
      ? new URL("yandex-callback.html", document.baseURI).href
      : __MTP_YANDEX_REDIRECT_URI__;
  try {
    const parsed = new URL(redirectUri);
    const current = new URL(document.baseURI);
    if (parsed.origin !== current.origin || !parsed.pathname.endsWith("/yandex-callback.html"))
      return undefined;
  } catch {
    return undefined;
  }
  return {
    clientId: YANDEX_PUBLIC_CLIENT_ID,
    redirectUri
  };
}
