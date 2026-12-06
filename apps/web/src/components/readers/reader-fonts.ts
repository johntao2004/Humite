// 统一阅读字体、偏好默认值与存储解析；不可用设置回退到可用预设。
// Centralizes reader fonts, preference defaults and storage parsing with fallbacks for unavailable settings.
import type { ReaderFont, ReaderFontKind } from "../../domain/types";
import { tokens } from "../../theme/tokens";

export type ReaderTheme = "PAPER" | "WHITE" | "NIGHT";

export interface ReaderSettings {
  fontId: string;
  fontSize: number;
  pageTurnEnabled: boolean;
  theme: ReaderTheme;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  fontId: "source-han-sans-sc",
  fontSize: 19,
  pageTurnEnabled: true,
  theme: "PAPER",
};

export const PRESET_READER_FONTS: ReaderFont[] = [
  {
    id: "source-han-sans-sc",
    displayName: "思源黑体",
    familyName: "Source Han Sans SC",
    kind: "SANS",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/source-han-sans-sc-regular.woff2",
    licenseNote: "SIL Open Font License 1.1 · Adobe Source Han Sans",
  },
  {
    id: "lxgw-wenkai-screen",
    displayName: "霞鹜文楷",
    familyName: "LXGW WenKai Screen",
    kind: "SERIF",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/lxgw-wenkai-screen/font.css",
    licenseNote: "SIL Open Font License 1.1 · LXGW WenKai Screen",
  },
  {
    id: "zhuque-fangsong",
    displayName: "朱雀仿宋",
    familyName: "Zhuque Fangsong",
    kind: "SERIF",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/zhuque-fangsong/zhuque-fangsong.css",
    licenseNote: "SIL Open Font License 1.1 · TrionesType Zhuque Fangsong",
  },
  {
    id: "noto-serif-sc",
    displayName: "Noto 宋体",
    familyName: "Noto Serif SC",
    kind: "SERIF",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/noto-fonts.css",
    licenseNote: "SIL Open Font License 1.1 · Google Noto Serif CJK",
  },
  {
    id: "noto-sans-sc",
    displayName: "Noto 黑体",
    familyName: "Noto Sans SC",
    kind: "SANS",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/noto-fonts.css",
    licenseNote: "SIL Open Font License 1.1 · Google Noto Sans CJK",
  },
  {
    id: "literata",
    displayName: "Literata",
    familyName: "Literata",
    kind: "SERIF",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/latin/literata-latin-400-normal.woff2",
    licenseNote: "SIL Open Font License 1.1 · Google Fonts Literata",
  },
  {
    id: "eb-garamond",
    displayName: "EB Garamond",
    familyName: "EB Garamond",
    kind: "SERIF",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/latin/eb-garamond-latin-400-normal.woff2",
    licenseNote: "SIL Open Font License 1.1 · Octavio Pardo EB Garamond",
  },
  {
    id: "inter",
    displayName: "Inter",
    familyName: "Inter",
    kind: "SANS",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    contentUrl: "/fonts/latin/inter-latin-400-normal.woff2",
    licenseNote: "SIL Open Font License 1.1 · Rasmus Andersson Inter",
  },
];

const PRESET_FONT_NAME_KEYS = {
  "source-han-sans-sc": "settings.fonts.presetNames.sourceHanSansSc",
  "lxgw-wenkai-screen": "settings.fonts.presetNames.lxgwWenkaiScreen",
  "zhuque-fangsong": "settings.fonts.presetNames.zhuqueFangsong",
  "noto-serif-sc": "settings.fonts.presetNames.notoSerifSc",
  "noto-sans-sc": "settings.fonts.presetNames.notoSansSc",
  literata: "settings.fonts.presetNames.literata",
  "eb-garamond": "settings.fonts.presetNames.ebGaramond",
  inter: "settings.fonts.presetNames.inter",
} as const;

type PresetFontNameKey = (typeof PRESET_FONT_NAME_KEYS)[keyof typeof PRESET_FONT_NAME_KEYS];

const PRESET_FONT_NAME_KEY_MAP = new Map<string, PresetFontNameKey>(
  Object.entries(PRESET_FONT_NAME_KEYS) as Array<[string, PresetFontNameKey]>,
);

const LEGACY_BUILT_IN_FONT_IDS = new Set([
  "source-han-serif-sc",
  "alibaba-puhuiti",
]);

export const READER_FONT_FAMILY_BY_KIND: Record<ReaderFontKind, string> = {
  SERIF: tokens.typography.fontFamily.readerSans,
  SANS: tokens.typography.fontFamily.readerSans,
};

/** Resolve localized display name for built-in SIL OFL preset fonts while keeping custom font names verbatim. */
export function readerFontDisplayName(
  font: Pick<ReaderFont, "id" | "source" | "displayName">,
  t: (key: PresetFontNameKey) => string,
): string {
  const presetKey = font.source === "PRESET" ? PRESET_FONT_NAME_KEY_MAP.get(font.id) : undefined;
  return presetKey ? t(presetKey) : font.displayName;
}

export function readerFontFamily(font?: Pick<ReaderFont, "familyName" | "kind" | "source">): string {
  if (!font || font.familyName === "Source Han Sans SC") return tokens.typography.fontFamily.readerSans;
  const fallback = READER_FONT_FAMILY_BY_KIND[font.kind];
  return `"${font.familyName}", ${fallback}`;
}

export function readReaderSettings(storageKey: string, fonts?: ReaderFont[]): ReaderSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Partial<ReaderSettings> | null;
    const storedFontId = typeof parsed?.fontId === "string" ? parsed.fontId : undefined;
    const migratedFontId = storedFontId && LEGACY_BUILT_IN_FONT_IDS.has(storedFontId)
      ? DEFAULT_READER_SETTINGS.fontId
      : storedFontId;
    const fontId = migratedFontId && (!fonts || fonts.some((font) => font.id === migratedFontId && font.status === "ENABLED"))
      ? migratedFontId
      : DEFAULT_READER_SETTINGS.fontId;
    const fontSize = typeof parsed?.fontSize === "number" && parsed.fontSize >= 16 && parsed.fontSize <= 28
      ? parsed.fontSize
      : DEFAULT_READER_SETTINGS.fontSize;
    const theme = parsed?.theme === "PAPER" || parsed?.theme === "WHITE" || parsed?.theme === "NIGHT"
      ? parsed.theme
      : DEFAULT_READER_SETTINGS.theme;
    const pageTurnEnabled = typeof parsed?.pageTurnEnabled === "boolean"
      ? parsed.pageTurnEnabled
      : DEFAULT_READER_SETTINGS.pageTurnEnabled;
    return { fontId, fontSize, pageTurnEnabled, theme };
  } catch {
    return DEFAULT_READER_SETTINGS;
  }
}
