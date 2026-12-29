import { useEffect } from "react";
import { APP_BRAND } from "../../config/constants.js";
import { useTerminal } from "./context.js";
export function LocaleEffect() {
  const { state } = useTerminal();
  const locale = state.preferences.locale ?? "ru";
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = locale === "en" ? APP_BRAND.titleEn : APP_BRAND.titleRu;
  }, [locale]);
  return null;
}
