import { afterEach, describe, expect, it } from "vitest";
import { setActiveLocale } from "../i18n/active-locale";
import { api, ApiRequestError } from "./client";

function signInDemo(role: "OWNER" | "MEMBER", id = role === "OWNER" ? "user-owner" : "user-member") {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id,
    username: role.toLowerCase(),
    displayName: role === "OWNER" ? "林" : "家庭成员",
    role,
    mustChangePassword: false,
  }));
}

describe("demo mode book status and detail persistence", () => {
  afterEach(() => {
    sessionStorage.clear();
    setActiveLocale("zh-CN");
  });

  it("persists isRead, archived, and publiclyVisible across getBook, listBooks, getBookMetadata, and getDisplayBookMetadata", async () => {
    signInDemo("OWNER");
    setActiveLocale("zh-CN");

    const updatedStatus = await api.updateBookStatus("book-2", {
      isRead: true,
      archived: true,
      publiclyVisible: false,
    });
    expect(updatedStatus).toEqual({
      bookId: "book-2",
      isRead: true,
      archived: true,
      publiclyVisible: false,
    });

    const book = await api.getBook("book-2");
    expect(book.isRead).toBe(true);
    expect(book.archived).toBe(true);

    const listed = await api.listBooks();
    expect(listed.items.find((item) => item.id === "book-2")?.isRead).toBe(true);
    expect(listed.items.find((item) => item.id === "book-2")?.archived).toBe(true);

    const metadata = await api.getBookMetadata("book-2");
    expect(metadata.isRead).toBe(true);
    expect(metadata.archived).toBe(true);
    expect(metadata.publiclyVisible).toBe(false);

    await expect(api.getDisplayBook("book-2")).rejects.toThrow("这本书不在公共展示书目中");

    await api.updateBookStatus("book-2", { isRead: false, publiclyVisible: true });
    const afterRestore = await api.getBookMetadata("book-2");
    expect(afterRestore.isRead).toBe(false);
    expect(afterRestore.archived).toBe(true);
    expect(afterRestore.publiclyVisible).toBe(true);
  });

  it("persists identifiers, rating, series, subtitle, translators, title rename, and simulates 409 conflict before confirmFileConflicts", async () => {
    signInDemo("OWNER");
    setActiveLocale("zh-CN");
    const book = await api.getBook("book-3");
    const existing = await api.getBookMetadata("book-3");

    await expect(api.updateBookMetadata(book, {
      ...existing,
      title: "已存在的书名",
      manualFields: ["title"],
      writeBack: true,
      confirmFileConflicts: false,
    })).rejects.toMatchObject({
      status: 409,
      code: "FILE_OPERATION_CONFLICT",
      conflicts: [expect.objectContaining({ code: "TARGET_EXISTS" })],
    });

    const unchanged = await api.getBook("book-3");
    expect(unchanged.title).toBe(book.title);
    expect(unchanged.relativePath).toBe(book.relativePath);

    const savedConflict = await api.updateBookMetadata(book, {
      ...existing,
      title: "已存在的书名",
      subtitle: "演示副标题",
      translators: ["演示译者"],
      identifiers: [
        { type: "ISBN", value: "9787302123456" },
        { type: "DOI", value: "10.1000/demo" },
      ],
      rating: 5,
      series: "演示丛书",
      seriesIndex: 2.5,
      description: "## Markdown 简介\n\n**加粗**",
      manualFields: ["title", "subtitle", "translators", "identifiers", "rating", "series", "seriesIndex", "description"],
      writeBack: true,
      confirmFileConflicts: true,
    });
    expect(savedConflict.metadata.title).toBe("已存在的书名");
    expect(savedConflict.metadata.identifiers).toEqual([
      { type: "ISBN", value: "9787302123456" },
      { type: "DOI", value: "10.1000/demo" },
    ]);
    expect(savedConflict.metadata.isbn).toBe("9787302123456");
    expect(savedConflict.metadata.rating).toBe(5);
    expect(savedConflict.metadata.series).toBe("演示丛书");
    expect(savedConflict.metadata.seriesIndex).toBe(2.5);
    expect(savedConflict.writeBackOperation?.status).toBe("SUCCEEDED");
    expect((await api.getBook("book-3")).relativePath).toBe(book.relativePath);

    const cleanRename = await api.updateBookMetadata(await api.getBook("book-3"), {
      ...savedConflict.metadata,
      title: "全新书名",
      rating: undefined,
      manualFields: ["title", "rating"],
      writeBack: true,
      confirmFileConflicts: false,
    });
    expect(cleanRename.metadata.title).toBe("全新书名");
    expect(cleanRename.metadata.rating).toBeUndefined();
    expect((await api.getBook("book-3")).relativePath).toContain("全新书名.pdf");
    const publicMeta = await api.getDisplayBookMetadata("book-3");
    expect(publicMeta.identifiers).toEqual([
      { type: "ISBN", value: "9787302123456" },
      { type: "DOI", value: "10.1000/demo" },
    ]);
    expect(publicMeta.rating).toBeUndefined();
    expect(ApiRequestError).toBeDefined();
  });

  it("rejects incomplete identifiers, deduplicates entries, and preserves identifiers/isbn on partial updates", async () => {
    signInDemo("OWNER");
    setActiveLocale("zh-CN");
    const book = await api.getBook("book-1");
    const existing = await api.getBookMetadata("book-1");

    await expect(api.updateBookMetadata(book, {
      ...existing,
      identifiers: [{ type: "DOI", value: "" }],
      manualFields: ["identifiers"],
      writeBack: false,
      confirmFileConflicts: false,
    })).rejects.toMatchObject({
      status: 400,
      code: "INVALID_BOOK_IDENTIFIER",
    });

    const deduped = await api.updateBookMetadata(book, {
      ...existing,
      identifiers: [
        { type: " ISBN ", value: " 9787100000017 " },
        { type: "ISBN", value: "9787100000017" },
        { type: "DOI", value: "10.1000/unique" },
        { type: "DOI", value: "10.1000/unique" },
        { type: " ", value: " " },
      ],
      manualFields: ["identifiers"],
      writeBack: false,
      confirmFileConflicts: false,
    });
    expect(deduped.metadata.identifiers).toEqual([
      { type: "ISBN", value: "9787100000017" },
      { type: "DOI", value: "10.1000/unique" },
    ]);
    expect(deduped.metadata.isbn).toBe("9787100000017");

    const partialTitleUpdate = await api.updateBookMetadata(await api.getBook("book-1"), {
      ...deduped.metadata,
      title: "局部更新标题",
      identifiers: [],
      isbn: "",
      manualFields: ["title"],
      writeBack: false,
      confirmFileConflicts: false,
    });
    expect(partialTitleUpdate.metadata.title).toBe("局部更新标题");
    expect(partialTitleUpdate.metadata.identifiers).toEqual([
      { type: "ISBN", value: "9787100000017" },
      { type: "DOI", value: "10.1000/unique" },
    ]);
    expect(partialTitleUpdate.metadata.isbn).toBe("9787100000017");
  });
});
