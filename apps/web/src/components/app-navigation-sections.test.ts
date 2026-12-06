import { describe, expect, it } from "vitest";
import {
  articlesNavigationSections,
  getArticlesNavigationSections,
  getLibraryNavigationSections,
  getNotesNavigationSections,
  libraryNavigationSections,
  notesNavigationSections,
} from "./app-navigation-sections";

describe("app-navigation-sections", () => {
  it("preserves backwards-compatible static Chinese exports", () => {
    expect(libraryNavigationSections).toEqual([
      { label: "书库概览", path: "/library/overview", requiresUser: true },
      { label: "知识图谱", path: "/knowledge-graph", requiresUser: false },
      { label: "3D 书库", path: "/virtual-library", requiresUser: false },
    ]);
    expect(articlesNavigationSections).toEqual([]);
    expect(notesNavigationSections).toEqual([
      { label: "书籍笔记", path: "/annotations/books" },
      { label: "文章笔记", path: "/annotations/articles" },
    ]);
  });

  it("returns localized navigation sections for zh-CN and en", () => {
    expect(getLibraryNavigationSections("zh-CN")).toEqual(libraryNavigationSections);
    expect(getLibraryNavigationSections("en")).toEqual([
      { label: "Overview", path: "/library/overview", requiresUser: true },
      { label: "Knowledge Graph", path: "/knowledge-graph", requiresUser: false },
      { label: "3D Library", path: "/virtual-library", requiresUser: false },
    ]);

    expect(getArticlesNavigationSections("en")).toEqual([]);

    expect(getNotesNavigationSections("zh-CN")).toEqual(notesNavigationSections);
    expect(getNotesNavigationSections("en")).toEqual([
      { label: "Book Notes", path: "/annotations/books" },
      { label: "Article Notes", path: "/annotations/articles" },
    ]);
  });
});
