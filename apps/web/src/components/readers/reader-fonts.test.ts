// 验证字体失效回退、延迟加载与翻页开关持久化，避免未完成字体查询就丢失用户选择。
// Checks disabled-font fallback, delayed font loading and persisted page-turn choice without dropping a selection prematurely.
import { describe, expect, it, beforeEach } from "vitest";
import { translate } from "../../i18n/messages";
import {
  DEFAULT_READER_SETTINGS,
  PRESET_READER_FONTS,
  readReaderSettings,
  readerFontDisplayName,
  readerFontFamily,
} from "./reader-fonts";

describe("reader settings", () => {
  beforeEach(() => localStorage.clear());

  it("falls back when a stored font is no longer enabled", () => {
    localStorage.setItem("reader", JSON.stringify({ fontId: "stale-font", fontSize: 26, theme: "NIGHT" }));
    expect(readReaderSettings("reader", PRESET_READER_FONTS)).toEqual({ ...DEFAULT_READER_SETTINGS, fontSize: 26, theme: "NIGHT" });
  });

  it("ships open-source SIL OFL preset fonts and resolves each preset family cleanly", () => {
    expect(PRESET_READER_FONTS.map((font) => font.id)).toEqual([
      "source-han-sans-sc",
      "lxgw-wenkai-screen",
      "zhuque-fangsong",
      "noto-serif-sc",
      "noto-sans-sc",
      "literata",
      "eb-garamond",
      "inter",
    ]);
    for (const font of PRESET_READER_FONTS) {
      expect(font).toMatchObject({ source: "PRESET", status: "ENABLED" });
      expect(font.licenseNote).toContain("SIL Open Font License 1.1");
    }
    expect(readerFontFamily(PRESET_READER_FONTS[0])).toContain("Source Han Sans SC");
    expect(readerFontFamily(PRESET_READER_FONTS.find((font) => font.id === "lxgw-wenkai-screen"))).toMatch(/^"LXGW WenKai Screen", /);
    expect(readerFontFamily(PRESET_READER_FONTS.find((font) => font.id === "zhuque-fangsong"))).toMatch(/^"Zhuque Fangsong", /);
    expect(readerFontFamily(PRESET_READER_FONTS.find((font) => font.id === "literata"))).toMatch(/^"Literata", /);
  });

  it("localizes built-in preset display names while keeping custom display names intact", () => {
    const tZh = (key: Parameters<typeof translate>[1]) => translate("zh-CN", key);
    const tEn = (key: Parameters<typeof translate>[1]) => translate("en", key);
    const wenkai = PRESET_READER_FONTS.find((font) => font.id === "lxgw-wenkai-screen")!;
    const zhuque = PRESET_READER_FONTS.find((font) => font.id === "zhuque-fangsong")!;

    expect(readerFontDisplayName(wenkai, tZh)).toBe("霞鹜文楷");
    expect(readerFontDisplayName(wenkai, tEn)).toBe("LXGW WenKai Screen");
    expect(readerFontDisplayName(zhuque, tZh)).toBe("朱雀仿宋");
    expect(readerFontDisplayName(zhuque, tEn)).toBe("Zhuque Fangsong");
    expect(readerFontDisplayName({ id: "custom-1", source: "CUSTOM", displayName: "自定义衬线" }, tEn)).toBe("自定义衬线");
  });

  it.each(["lxgw-wenkai-screen", "zhuque-fangsong", "noto-serif-sc", "noto-sans-sc", "literata", "eb-garamond", "inter"])(
    "preserves open-source preset font %s when enabled",
    (fontId) => {
      localStorage.setItem("reader", JSON.stringify({ ...DEFAULT_READER_SETTINGS, fontId }));
      expect(readReaderSettings("reader", PRESET_READER_FONTS).fontId).toBe(fontId);
    },
  );

  it.each(["source-han-serif-sc", "alibaba-puhuiti"])("migrates legacy or redundant built-in font %s", (fontId) => {
    localStorage.setItem("reader", JSON.stringify({ ...DEFAULT_READER_SETTINGS, fontId }));
    expect(readReaderSettings("reader", PRESET_READER_FONTS).fontId).toBe("source-han-sans-sc");
  });

  it("preserves an uploaded serif font and falls back to the shared Sans family", () => {
    const family = readerFontFamily({ familyName: "My Custom Serif", kind: "SERIF", source: "CUSTOM" });
    expect(family).toBe('"My Custom Serif", Source Han Sans SC, sans-serif');
  });

  it("keeps a custom font id until the enabled font list is loaded", () => {
    localStorage.setItem("reader", JSON.stringify({ fontId: "custom-family", fontSize: 20, theme: "PAPER" }));
    expect(readReaderSettings("reader").fontId).toBe("custom-family");
  });

  it("persists an explicit choice to disable page-turn effects", () => {
    localStorage.setItem("reader", JSON.stringify({
      ...DEFAULT_READER_SETTINGS,
      pageTurnEnabled: false,
    }));

    expect(readReaderSettings("reader").pageTurnEnabled).toBe(false);
  });
});
