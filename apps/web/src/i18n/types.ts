import type { AppLocale } from "../domain/types";

export type { AppLocale } from "../domain/types";

export const SUPPORTED_LOCALES = ["zh-CN", "en"] as const;
export const DEFAULT_LOCALE: AppLocale = "zh-CN";

export type LocaleResolutionSource =
  | "forced"
  | "user"
  | "guest"
  | "browser"
  | "site"
  | "default";

export type TranslationParams = Record<string, string | number>;

export type DeepMessageSchema<T> = {
  readonly [K in keyof T]: T[K] extends string
    ? string
    : T[K] extends Record<string, unknown>
      ? DeepMessageSchema<T[K]>
      : never;
};

type Join<K extends string, P extends string> = `${K}.${P}`;

export type MessageKeyOf<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends Record<string, unknown>
      ? Join<K, MessageKeyOf<T[K]>>
      : never;
}[keyof T & string];
