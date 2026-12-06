import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";

/** Shared labels and paths for AppShell submenus and the role page tree. */
export const libraryNavigationSections = [
  { label: "书库概览", path: "/library/overview", requiresUser: true },
  { label: "知识图谱", path: "/knowledge-graph", requiresUser: false },
  { label: "3D 书库", path: "/virtual-library", requiresUser: false },
] as const;

export interface NavigationSection {
  readonly label: string;
  readonly path: string;
}

export interface LibraryNavigationSection extends NavigationSection {
  readonly requiresUser: boolean;
}

export const articlesNavigationSections: readonly NavigationSection[] = [];

export const notesNavigationSections = [
  { label: "书籍笔记", path: "/annotations/books" },
  { label: "文章笔记", path: "/annotations/articles" },
] as const;

export function getLibraryNavigationSections(
  locale: AppLocale = getActiveLocale(),
): readonly LibraryNavigationSection[] {
  return [
    { label: translate(locale, "nav.librarySub.overview"), path: "/library/overview", requiresUser: true },
    { label: translate(locale, "nav.librarySub.knowledgeGraph"), path: "/knowledge-graph", requiresUser: false },
    { label: translate(locale, "nav.librarySub.virtualLibrary"), path: "/virtual-library", requiresUser: false },
  ];
}

export function getArticlesNavigationSections(
  _locale: AppLocale = getActiveLocale(),
): readonly NavigationSection[] {
  return articlesNavigationSections;
}

export function getNotesNavigationSections(
  locale: AppLocale = getActiveLocale(),
): readonly NavigationSection[] {
  return [
    { label: translate(locale, "nav.notesSub.bookNotes"), path: "/annotations/books" },
    { label: translate(locale, "nav.notesSub.articleNotes"), path: "/annotations/articles" },
  ];
}
