import { readLocalPreference, removeLocalPreference, saveLocalPreference } from "../utils/local-preferences";
import { DEFAULT_LOCALE, type AppLocale, type LocaleResolutionSource } from "./types";

export const GUEST_LANGUAGE_STORAGE_KEY = "humite-guest-language";

export function normalizeAppLocale(value: unknown): AppLocale | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/_/g, "-").toLowerCase();
  if (normalized === "zh-cn") return "zh-CN";
  if (normalized === "en") return "en";
  return null;
}

function normalizeBrowserTag(tag: string): AppLocale | null {
  const cleaned = tag.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned) return null;
  const primary = cleaned.split("-")[0];
  if (primary === "zh") return "zh-CN";
  if (primary === "en") return "en";
  return null;
}

export function normalizeBrowserLocale(
  languages?: string | readonly string[] | null,
  fallbackLanguage?: string | null,
): AppLocale | null {
  if (typeof languages === "string") {
    if (languages.trim()) {
      return normalizeBrowserTag(languages);
    }
  } else if (languages && languages.length > 0) {
    let hasNonEmptyTag = false;
    for (const tag of languages) {
      if (typeof tag !== "string" || !tag.trim()) continue;
      hasNonEmptyTag = true;
      const matched = normalizeBrowserTag(tag);
      if (matched) return matched;
    }
    if (hasNonEmptyTag) return null;
  }
  if (typeof fallbackLanguage === "string" && fallbackLanguage.trim()) {
    return normalizeBrowserTag(fallbackLanguage);
  }
  return null;
}

export function readNavigatorLanguages(): {
  languages?: readonly string[];
  language?: string;
} {
  if (typeof navigator === "undefined") return {};
  const languages = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : undefined;
  const language = typeof navigator.language === "string" ? navigator.language : undefined;
  return { languages, language };
}

export function readGuestLanguage(): AppLocale | null {
  return normalizeAppLocale(readLocalPreference(GUEST_LANGUAGE_STORAGE_KEY));
}

export function saveGuestLanguage(locale: AppLocale): void {
  saveLocalPreference(GUEST_LANGUAGE_STORAGE_KEY, locale);
}

export function clearGuestLanguage(): void {
  removeLocalPreference(GUEST_LANGUAGE_STORAGE_KEY);
}

export interface ResolveLocaleInput {
  forcedLocale?: AppLocale | null;
  isAuthenticated: boolean;
  userPreferredLanguage?: unknown;
  guestLanguage?: unknown;
  browserLanguages?: string | readonly string[] | null;
  browserLanguage?: string | null;
  siteDefaultLanguage?: unknown;
}

export function resolveLocaleWithSource(input: ResolveLocaleInput): {
  locale: AppLocale;
  source: LocaleResolutionSource;
} {
  const forced = normalizeAppLocale(input.forcedLocale);
  if (forced) return { locale: forced, source: "forced" };

  if (input.isAuthenticated) {
    const userLang = normalizeAppLocale(input.userPreferredLanguage);
    if (userLang) return { locale: userLang, source: "user" };
  } else {
    const guestLang = normalizeAppLocale(input.guestLanguage);
    if (guestLang) return { locale: guestLang, source: "guest" };
  }

  const browserLang = normalizeBrowserLocale(input.browserLanguages, input.browserLanguage);
  if (browserLang) return { locale: browserLang, source: "browser" };

  const siteLang = normalizeAppLocale(input.siteDefaultLanguage);
  if (siteLang) return { locale: siteLang, source: "site" };

  return { locale: DEFAULT_LOCALE, source: "default" };
}

export function resolveLocale(input: ResolveLocaleInput): AppLocale {
  return resolveLocaleWithSource(input).locale;
}
