import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearGuestLanguage,
  GUEST_LANGUAGE_STORAGE_KEY,
  normalizeAppLocale,
  normalizeBrowserLocale,
  readGuestLanguage,
  resolveLocale,
  resolveLocaleWithSource,
  saveGuestLanguage,
} from "./locale-resolution";

describe("locale normalization and resolution", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("normalizes canonical app locales strictly", () => {
    expect(normalizeAppLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeAppLocale("zh_cn")).toBe("zh-CN");
    expect(normalizeAppLocale("en")).toBe("en");
    expect(normalizeAppLocale("EN")).toBe("en");
    expect(normalizeAppLocale("zh-TW")).toBeNull();
    expect(normalizeAppLocale("en-US")).toBeNull();
    expect(normalizeAppLocale("fr")).toBeNull();
    expect(normalizeAppLocale(null)).toBeNull();
    expect(normalizeAppLocale(undefined)).toBeNull();
  });

  it("maps zh* and en* browser language tags in priority order and ignores unsupported tags", () => {
    expect(normalizeBrowserLocale(["zh-TW", "en-US"])).toBe("zh-CN");
    expect(normalizeBrowserLocale(["zh-HK"])).toBe("zh-CN");
    expect(normalizeBrowserLocale(["zh-Hant"])).toBe("zh-CN");
    expect(normalizeBrowserLocale(["zh"])).toBe("zh-CN");
    expect(normalizeBrowserLocale(["fr-FR", "en-GB", "zh-CN"])).toBe("en");
    expect(normalizeBrowserLocale(["fr-FR", "zh-TW"])).toBe("zh-CN");
    expect(normalizeBrowserLocale(["fr-FR", "ja-JP", "de"])).toBeNull();
    expect(normalizeBrowserLocale(["fr-FR", "ja"], "en-US")).toBeNull();
    expect(normalizeBrowserLocale(["", "  "], "en-US")).toBe("en");
    expect(normalizeBrowserLocale(["", "  "], "zh-TW")).toBe("zh-CN");
    expect(normalizeBrowserLocale(["", "  "])).toBeNull();
    expect(normalizeBrowserLocale(["", "fr-FR"], "en-US")).toBeNull();
    expect(normalizeBrowserLocale("  ", "en-US")).toBe("en");
    expect(normalizeBrowserLocale([], "en-US")).toBe("en");
    expect(normalizeBrowserLocale(undefined, "zh-SG")).toBe("zh-CN");
    expect(normalizeBrowserLocale(undefined, "ko-KR")).toBeNull();
  });

  it("does not populate guest storage until explicitly saved", () => {
    expect(readGuestLanguage()).toBeNull();
    expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull();

    saveGuestLanguage("en");
    expect(readGuestLanguage()).toBe("en");
    expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBe("en");

    clearGuestLanguage();
    expect(readGuestLanguage()).toBeNull();
  });

  it("enforces full precedence for unauthenticated visitors and authenticated users", () => {
    // Forced overrides everything
    expect(resolveLocaleWithSource({
      forcedLocale: "en",
      isAuthenticated: true,
      userPreferredLanguage: "zh-CN",
      browserLanguages: ["zh-CN"],
      siteDefaultLanguage: "zh-CN",
    })).toEqual({ locale: "en", source: "forced" });

    // Authenticated user explicit preference overrides browser and site default
    expect(resolveLocaleWithSource({
      isAuthenticated: true,
      userPreferredLanguage: "en",
      guestLanguage: "zh-CN",
      browserLanguages: ["zh-CN"],
      siteDefaultLanguage: "zh-CN",
    })).toEqual({ locale: "en", source: "user" });

    // Authenticated user with null preference MUST NOT be overridden by guestLanguage
    expect(resolveLocaleWithSource({
      isAuthenticated: true,
      userPreferredLanguage: null,
      guestLanguage: "en",
      browserLanguages: ["zh-CN"],
      siteDefaultLanguage: "en",
    })).toEqual({ locale: "zh-CN", source: "browser" });

    // Unauthenticated guest explicit switch overrides browser & site default
    expect(resolveLocaleWithSource({
      isAuthenticated: false,
      guestLanguage: "en",
      browserLanguages: ["zh-CN"],
      siteDefaultLanguage: "zh-CN",
    })).toEqual({ locale: "en", source: "guest" });

    // Unsupported browser falls back to site default
    expect(resolveLocaleWithSource({
      isAuthenticated: false,
      browserLanguages: ["fr-FR", "ja"],
      siteDefaultLanguage: "en",
    })).toEqual({ locale: "en", source: "site" });

    // Final fallback is zh-CN
    expect(resolveLocale({
      isAuthenticated: false,
      browserLanguages: ["ja"],
      siteDefaultLanguage: undefined,
    })).toBe("zh-CN");
  });
});
