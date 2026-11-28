import { QueryClientContext, useQuery } from "@tanstack/react-query";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import "dayjs/locale/en";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import { api } from "../api/client";
import { AuthContext } from "../auth/use-auth";
import type { SiteSettings } from "../domain/types";
import { setActiveLocale } from "./active-locale";
import {
  compareLocaleText,
  dayjsLocaleFor,
  formatBytes,
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
  htmlLangFor,
} from "./format";
import {
  clearGuestLanguage,
  GUEST_LANGUAGE_STORAGE_KEY,
  normalizeAppLocale,
  readGuestLanguage,
  readNavigatorLanguages,
  resolveLocaleWithSource,
  saveGuestLanguage,
} from "./locale-resolution";
import { getMessages, translate, type MessageKey, type Messages } from "./messages";
import {
  DEFAULT_LOCALE,
  type AppLocale,
  type LocaleResolutionSource,
  type TranslationParams,
} from "./types";

export interface I18nContextValue {
  locale: AppLocale;
  source: LocaleResolutionSource;
  hasProvider: boolean;
  messages: Messages;
  t: (key: MessageKey, params?: TranslationParams) => string;
  setLanguage: (next: AppLocale | null) => Promise<void>;
  setGuestLocale: (next: AppLocale | null) => void;
  formatDate: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
  formatTime: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatBytes: (bytes: number) => string;
  compareText: (left: string, right: string, options?: Intl.CollatorOptions) => number;
}

const defaultI18nValue: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  source: "default",
  hasProvider: false,
  messages: getMessages(DEFAULT_LOCALE),
  t: (key, params) => translate(DEFAULT_LOCALE, key, params),
  setLanguage: async () => undefined,
  setGuestLocale: () => undefined,
  formatDate: (value, options) => formatDate(value, DEFAULT_LOCALE, options),
  formatDateTime: (value, options) => formatDateTime(value, DEFAULT_LOCALE, options),
  formatTime: (value, options) => formatTime(value, DEFAULT_LOCALE, options),
  formatNumber: (value, options) => formatNumber(value, DEFAULT_LOCALE, options),
  formatBytes: (bytes) => formatBytes(bytes, DEFAULT_LOCALE),
  compareText: (left, right, options) => compareLocaleText(left, right, DEFAULT_LOCALE, options),
};

export const I18nContext = createContext<I18nContextValue>(defaultI18nValue);

export interface I18nProviderProps {
  forcedLocale?: AppLocale;
  browserLanguagesOverride?: readonly string[];
}

function SiteSettingsLocaleSync({ onChange }: { onChange: (locale: AppLocale | null) => void }) {
  const query = useQuery({
    queryKey: ["site-settings"],
    queryFn: ({ signal }) => api.siteSettings(signal),
    staleTime: 60_000,
  });
  const defaultLanguage = normalizeAppLocale(query.data?.defaultLanguage);
  useEffect(() => {
    onChange(defaultLanguage);
  }, [defaultLanguage, onChange]);
  return null;
}

export function I18nProvider({
  children,
  forcedLocale,
  browserLanguagesOverride,
}: PropsWithChildren<I18nProviderProps>) {
  const auth = useContext(AuthContext);
  const queryClient = useContext(QueryClientContext);
  const canSyncSiteSettings = Boolean(queryClient) && typeof api?.siteSettings === "function";

  const cachedSiteDefault = canSyncSiteSettings
    ? normalizeAppLocale(queryClient?.getQueryData<SiteSettings>(["site-settings"])?.defaultLanguage)
    : null;
  const [siteDefaultLanguage, setSiteDefaultLanguage] = useState<AppLocale | null>(cachedSiteDefault);
  const [guestLanguage, setGuestLanguageState] = useState<AppLocale | null>(readGuestLanguage);

  const isAuthenticated = Boolean(auth?.user);
  const userPreferredLanguage = normalizeAppLocale(auth?.user?.preferredLanguage);

  useEffect(() => {
    if (isAuthenticated && guestLanguage !== null) {
      clearGuestLanguage();
      setGuestLanguageState(null);
    }
  }, [guestLanguage, isAuthenticated]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === GUEST_LANGUAGE_STORAGE_KEY || event.key === null) {
        setGuestLanguageState(readGuestLanguage());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const navigatorLocales = browserLanguagesOverride === undefined ? readNavigatorLanguages() : undefined;
  const { locale, source } = resolveLocaleWithSource({
    forcedLocale,
    isAuthenticated,
    userPreferredLanguage,
    guestLanguage,
    browserLanguages: browserLanguagesOverride ?? navigatorLocales?.languages,
    browserLanguage: browserLanguagesOverride === undefined ? navigatorLocales?.language : undefined,
    siteDefaultLanguage: siteDefaultLanguage ?? cachedSiteDefault,
  });

  setActiveLocale(locale);
  dayjs.locale(dayjsLocaleFor(locale));

  useLayoutEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = htmlLangFor(locale);
    }
  }, [locale]);

  const setGuestLocale = useCallback((next: AppLocale | null) => {
    if (next === null) {
      clearGuestLanguage();
      setGuestLanguageState(null);
    } else {
      saveGuestLanguage(next);
      setGuestLanguageState(next);
    }
  }, []);

  const setLanguage = useCallback(async (next: AppLocale | null) => {
    if (auth?.user) {
      await auth.updateLanguagePreference(next);
      setGuestLocale(null);
      return;
    }
    setGuestLocale(next);
  }, [auth, setGuestLocale]);

  const value = useMemo<I18nContextValue>(() => ({
    locale,
    source,
    hasProvider: true,
    messages: getMessages(locale),
    t: (key, params) => translate(locale, key, params),
    setLanguage,
    setGuestLocale,
    formatDate: (val, options) => formatDate(val, locale, options),
    formatDateTime: (val, options) => formatDateTime(val, locale, options),
    formatTime: (val, options) => formatTime(val, locale, options),
    formatNumber: (val, options) => formatNumber(val, locale, options),
    formatBytes: (bytes) => formatBytes(bytes, locale),
    compareText: (left, right, options) => compareLocaleText(left, right, locale, options),
  }), [locale, setGuestLocale, setLanguage, source]);

  return (
    <I18nContext.Provider value={value}>
      {canSyncSiteSettings && <SiteSettingsLocaleSync onChange={setSiteDefaultLanguage} />}
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
