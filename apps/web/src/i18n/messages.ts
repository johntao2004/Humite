import { enMessages } from "./locales/en";
import { zhMessages, type MessageKey, type Messages } from "./locales/zh-CN";
import { DEFAULT_LOCALE, type AppLocale, type TranslationParams } from "./types";

export type { MessageKey, Messages } from "./locales/zh-CN";

export const MESSAGES_BY_LOCALE: Record<AppLocale, Messages> = {
  "zh-CN": zhMessages,
  en: enMessages,
};

export function getMessages(locale: AppLocale): Messages {
  return MESSAGES_BY_LOCALE[locale] ?? MESSAGES_BY_LOCALE[DEFAULT_LOCALE];
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, token)) return match;
    return String(params[token]);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveKey(messages: Messages, key: MessageKey): string | null {
  const segments = key.split(".");
  let current: unknown = messages;
  for (const segment of segments) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return null;
    }
    current = current[segment];
  }
  return typeof current === "string" ? current : null;
}

export function translate(
  locale: AppLocale,
  key: MessageKey,
  params?: TranslationParams,
): string {
  const localized = resolveKey(getMessages(locale), key);
  const resolved = localized ?? resolveKey(MESSAGES_BY_LOCALE[DEFAULT_LOCALE], key);
  if (resolved === null) return String(key);
  return interpolate(resolved, params);
}
