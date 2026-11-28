import { DEFAULT_LOCALE, type AppLocale } from "./types";

let activeLocale: AppLocale = DEFAULT_LOCALE;

export function getActiveLocale(): AppLocale {
  return activeLocale;
}

export function setActiveLocale(locale: AppLocale): void {
  activeLocale = locale;
}
