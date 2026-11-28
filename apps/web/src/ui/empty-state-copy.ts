// 集中空态标题以保持各页面一致，加载或错误状态不应仅因空数组就使用这些标题。
// Centralizes empty-state titles; loading/errors should not appear empty merely because an array has no entries yet.
import { useMemo } from "react";
import { useI18n } from "../i18n/I18nContext";
import { translate } from "../i18n/messages";
import { DEFAULT_LOCALE, type AppLocale } from "../i18n/types";

export const EMPTY_CATALOG_TITLE = "暂无书籍";
export const EMPTY_READING_NOTES_TITLE = "暂无阅读笔记";
export const EMPTY_BOOKLISTS_TITLE = "暂无书单";
export const EMPTY_CATEGORIES_TITLE = "暂无分类";
export const EMPTY_RECYCLE_BIN_TITLE = "回收站为空";
export const EMPTY_MATCHING_BOOKS_TITLE = "未找到匹配的书籍";
export const EMPTY_ANNOTATIONS_TITLE = "暂无批注";

export type EmptyStateCopyKey =
  | "catalog"
  | "readingNotes"
  | "booklists"
  | "categories"
  | "recycleBin"
  | "matchingBooks"
  | "annotations";

export function getEmptyStateTitle(key: EmptyStateCopyKey, locale: AppLocale = DEFAULT_LOCALE): string {
  return translate(locale, `ui.emptyState.${key}`);
}

export function useEmptyStateCopy() {
  const { locale } = useI18n();
  return useMemo(() => ({
    catalog: getEmptyStateTitle("catalog", locale),
    readingNotes: getEmptyStateTitle("readingNotes", locale),
    booklists: getEmptyStateTitle("booklists", locale),
    categories: getEmptyStateTitle("categories", locale),
    recycleBin: getEmptyStateTitle("recycleBin", locale),
    matchingBooks: getEmptyStateTitle("matchingBooks", locale),
    annotations: getEmptyStateTitle("annotations", locale),
  }), [locale]);
}
