import type { AppLocale } from "./types";

export function htmlLangFor(locale: AppLocale): AppLocale {
  return locale;
}

export function dayjsLocaleFor(locale: AppLocale): "zh-cn" | "en" {
  return locale === "en" ? "en" : "zh-cn";
}

function toValidDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(
  value: Date | string | number,
  locale: AppLocale,
  options: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" },
): string {
  const date = toValidDate(value);
  if (!date) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(locale, options).format(date);
}

export function formatDateTime(
  value: Date | string | number,
  locale: AppLocale,
  options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  },
): string {
  const date = toValidDate(value);
  if (!date) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(locale, options).format(date);
}

export function formatTime(
  value: Date | string | number,
  locale: AppLocale,
  options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" },
): string {
  const date = toValidDate(value);
  if (!date) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat(locale, options).format(date);
}

export function formatNumber(
  value: number,
  locale: AppLocale,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number, locale: AppLocale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return `0 ${BYTE_UNITS[0]}`;
  if (bytes < 1024) return `${formatNumber(Math.round(bytes), locale)} ${BYTE_UNITS[0]}`;
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted = formatNumber(value, locale, {
    minimumFractionDigits: value >= 100 ? 0 : 1,
    maximumFractionDigits: value >= 100 ? 0 : 1,
  });
  return `${formatted} ${BYTE_UNITS[unitIndex]}`;
}

export function createCollator(locale: AppLocale, options?: Intl.CollatorOptions): Intl.Collator {
  return new Intl.Collator(locale, options);
}

export function compareLocaleText(
  left: string,
  right: string,
  locale: AppLocale,
  options?: Intl.CollatorOptions,
): number {
  return createCollator(locale, options).compare(left, right);
}

export function toLocaleLower(value: string, locale: AppLocale): string {
  return value.toLocaleLowerCase(locale);
}
