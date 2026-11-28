import { describe, expect, it } from "vitest";
import { enMessages } from "./locales/en";
import { zhMessages } from "./locales/zh-CN";
import { getMessages, interpolate, MESSAGES_BY_LOCALE, translate } from "./messages";
import { SUPPORTED_LOCALES } from "./types";

function flattenLeaves(obj: Record<string, unknown>, prefix = ""): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      entries.push([path, value]);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      entries.push(...flattenLeaves(value as Record<string, unknown>, path));
    } else {
      throw new Error(`Unexpected leaf value type at ${path}`);
    }
  }
  return entries;
}

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]).sort();
}

const CJK_CHAR_PATTERN = /[\u3000-\u303F\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
const ALLOWED_CJK_IN_EN_KEYS = new Set<string>(["common.locales.zhCN"]);

describe("i18n message catalogs", () => {
  it("maintains strict key parity, non-empty strings, placeholder parity, and CJK guard across locales", () => {
    const zhLeaves = flattenLeaves(zhMessages as unknown as Record<string, unknown>);
    const enLeaves = flattenLeaves(enMessages as unknown as Record<string, unknown>);

    expect(zhLeaves.map(([k]) => k)).toEqual(enLeaves.map(([k]) => k));

    const enMap = new Map(enLeaves);
    for (const allowedKey of ALLOWED_CJK_IN_EN_KEYS) {
      expect(enMap.has(allowedKey), `allowlisted key "${allowedKey}" must exist in en catalog`).toBe(true);
    }

    for (const [key, zhValue] of zhLeaves) {
      const enValue = enMap.get(key);
      expect(zhValue.trim().length, `zh-CN key "${key}" must be non-empty`).toBeGreaterThan(0);
      expect(enValue?.trim().length ?? 0, `en key "${key}" must be non-empty`).toBeGreaterThan(0);
      expect(extractPlaceholders(zhValue), `placeholder mismatch for "${key}"`).toEqual(
        extractPlaceholders(enValue ?? ""),
      );
      if (!ALLOWED_CJK_IN_EN_KEYS.has(key)) {
        expect(CJK_CHAR_PATTERN.test(enValue ?? ""), `unexpected CJK character in en key "${key}": ${enValue}`).toBe(false);
      }
    }
  });

  it("exposes catalogs for all supported locales and interpolates parameters safely", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(MESSAGES_BY_LOCALE[locale]).toBeDefined();
      expect(getMessages(locale).common.appName).toBe("Humite");
    }

    expect(interpolate("Hello {name}, {count} items", { name: "Ada", count: 3 })).toBe("Hello Ada, 3 items");
    expect(interpolate("Unchanged {missing}", { other: 1 })).toBe("Unchanged {missing}");
    expect(translate("zh-CN", "ui.pagination.total", { total: 42 })).toBe("共 42 条");
    expect(translate("en", "ui.pagination.total", { total: 42 })).toBe("42 items");
    expect(translate("en", "missing.unknown.key" as never)).toBe("missing.unknown.key");
  });
});
