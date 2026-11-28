import { describe, expect, it } from "vitest";
import {
  compareLocaleText,
  dayjsLocaleFor,
  formatBytes,
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
  htmlLangFor,
  toLocaleLower,
} from "./format";

describe("i18n format helpers", () => {
  it("maps html lang and dayjs locales", () => {
    expect(htmlLangFor("zh-CN")).toBe("zh-CN");
    expect(htmlLangFor("en")).toBe("en");
    expect(dayjsLocaleFor("zh-CN")).toBe("zh-cn");
    expect(dayjsLocaleFor("en")).toBe("en");
  });

  it("formats dates, times, numbers, and byte sizes cleanly", () => {
    const sample = new Date("2026-03-15T14:30:00Z");
    expect(formatDate(sample, "zh-CN")).toContain("2026");
    expect(formatDate(sample, "en")).toContain("2026");
    expect(formatDateTime(sample, "en").length).toBeGreaterThan(0);
    expect(formatTime(sample, "zh-CN").length).toBeGreaterThan(0);
    expect(formatDate("invalid-date", "en")).toBe("invalid-date");

    expect(formatNumber(12345, "en")).toBe("12,345");
    expect(formatBytes(512, "en")).toBe("512 B");
    expect(formatBytes(2048, "zh-CN")).toBe("2.0 KB");
    expect(compareLocaleText("a", "b", "en")).toBeLessThan(0);
    expect(toLocaleLower("HUMITE", "en")).toBe("humite");
  });
});
