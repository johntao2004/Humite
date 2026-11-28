import { afterEach, describe, expect, it } from "vitest";
import { setActiveLocale } from "../i18n/active-locale";
import { api, request } from "./client";

function signInDemo(role: "OWNER" | "MEMBER", id = role === "OWNER" ? "user-owner" : "user-member") {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id,
    username: role.toLowerCase(),
    displayName: role === "OWNER" ? "林" : "家庭成员",
    role,
    mustChangePassword: false,
  }));
}

describe("demo mode API localization", () => {
  afterEach(() => {
    sessionStorage.clear();
    setActiveLocale("zh-CN");
  });

  it("localizes metadata provider descriptions for both get and update in zh-CN and en", async () => {
    setActiveLocale("zh-CN");
    const zhInitial = await api.getMetadataProviderSettings();
    expect(zhInitial.providers.find((p) => p.id === "OPEN_LIBRARY")?.description).toBe(
      "按 ISBN、书名与作者查询作品及各版本资料。",
    );
    const zhUpdated = await api.updateMetadataProviderSettings({
      providers: [{ id: "OPEN_LIBRARY", enabled: true }, { id: "WIKIDATA", enabled: true }],
    });
    expect(zhUpdated.providers.find((p) => p.id === "WIKIDATA")?.description).toBe(
      "查询开放书目、版本与出版信息。",
    );

    setActiveLocale("en");
    const enInitial = await api.getMetadataProviderSettings();
    expect(enInitial.providers.find((p) => p.id === "OPEN_LIBRARY")?.description).toBe(
      "Look up works and editions by ISBN, title, and author.",
    );
    const enUpdated = await api.updateMetadataProviderSettings({
      providers: [{ id: "OPEN_LIBRARY", enabled: true }, { id: "WIKIDATA", enabled: false }],
    });
    expect(enUpdated.providers.find((p) => p.id === "OPEN_LIBRARY")?.description).toBe(
      "Look up works and editions by ISBN, title, and author.",
    );
    expect(enUpdated.providers.find((p) => p.id === "WIKIDATA")?.description).toBe(
      "Look up open bibliographic records, editions, and publication details.",
    );
  });

  it("localizes demo reading post errors and source fallbacks in zh-CN and en", async () => {
    signInDemo("OWNER");

    for (const [locale, expected] of [
      ["zh-CN", {
        bookFallback: "书籍",
        articleFallback: "文章",
        notFound: "随笔不存在或无权访问。",
        invalid: "请填写有效的随笔标题和正文。",
        conflict: "随笔已在其他页面更新，请刷新后重试。",
        invalidPath: "随笔接口路径无效。",
      }],
      ["en", {
        bookFallback: "Book",
        articleFallback: "Article",
        notFound: "Reading post not found or access denied.",
        invalid: "Please enter a valid post title and body.",
        conflict: "This reading post was updated on another page. Please refresh and try again.",
        invalidPath: "Invalid reading post endpoint path.",
      }],
    ] as const) {
      setActiveLocale(locale);
      const bookPost = await request<{ id: string; sourceTitle: string; revision: number }>("/reading-posts", {
        method: "POST",
        body: JSON.stringify({ kind: "BOOK", sourceId: "unknown-book", title: "Note", markdown: "Body" }),
      });
      expect(bookPost.sourceTitle).toBe(expected.bookFallback);

      const articlePost = await request<{ id: string; sourceTitle: string }>("/reading-posts", {
        method: "POST",
        body: JSON.stringify({ kind: "ARTICLE", sourceId: "article-1", title: "Article Note", markdown: "Body" }),
      });
      expect(articlePost.sourceTitle).toBe(expected.articleFallback);

      await expect(request("/reading-posts/BOOK/does-not-exist")).rejects.toThrow(expected.notFound);
      await expect(request("/reading-posts/BOOK/does-not-exist", {
        method: "PUT",
        body: JSON.stringify({ title: "A", markdown: "B", revision: 1 }),
      })).rejects.toThrow(expected.notFound);
      await expect(request(`/reading-posts/BOOK/${bookPost.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: "", markdown: "B", revision: 1 }),
      })).rejects.toThrow(expected.invalid);
      await expect(request(`/reading-posts/BOOK/${bookPost.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: "Updated", markdown: "Body", revision: 99 }),
      })).rejects.toThrow(expected.conflict);
      await expect(request("/reading-posts/unknown/path")).rejects.toThrow(expected.invalidPath);
    }
  });

  it("localizes demo category, booklist, display book, and book errors in zh-CN and en", async () => {
    for (const [locale, expected] of [
      ["zh-CN", {
        authRequired: "请先登录。",
        categoryNotFound: "未找到这个分类",
        categoryForbidden: "只有站点所有者或管理员可以维护分类",
        categoryExists: "已经存在同名分类",
        categoryChanged: "分类列表已经变化，请刷新后重试",
        booklistNotFound: "未找到这个书单",
        officialForbidden: "只有站点所有者或管理员可以创建官方书单",
        booklistTitleExists: "已有同名书单，请换一个名称。",
        booklistEditForbidden: "只有书单创建者可以修改这个书单",
        booklistDeleteForbidden: "只有书单创建者可以删除这个书单",
        booklistChanged: "书单已经变化，请刷新后重试",
        booklistPublicOnly: "公开书单只能包含公共书目",
        displayNotPublic: "这本书不在公共展示书目中",
        displayChanged: "公共书单已发生变化，请刷新后重试。",
        displayUnavailable: "只能公开已有可用书籍",
        bookNotFound: "未找到这本书",
      }],
      ["en", {
        authRequired: "Please sign in first.",
        categoryNotFound: "Category not found.",
        categoryForbidden: "Only the site owner or administrators can manage categories.",
        categoryExists: "A category with this name already exists.",
        categoryChanged: "The category list has changed. Please refresh and try again.",
        booklistNotFound: "Booklist not found.",
        officialForbidden: "Only the site owner or administrators can create official booklists.",
        booklistTitleExists: "A booklist with this name already exists. Please choose another.",
        booklistEditForbidden: "Only the booklist creator can modify this booklist.",
        booklistDeleteForbidden: "Only the booklist creator can delete this booklist.",
        booklistChanged: "This booklist has changed. Please refresh and try again.",
        booklistPublicOnly: "Public booklists can only contain public books.",
        displayNotPublic: "This book is not in the public display catalog.",
        displayChanged: "The public display list has changed. Please refresh and try again.",
        displayUnavailable: "Only existing available books can be published.",
        bookNotFound: "Book not found.",
      }],
    ] as const) {
      setActiveLocale(locale);
      sessionStorage.clear();

      await expect(api.getCategory("missing-cat")).rejects.toThrow(expected.categoryNotFound);
      await expect(api.listCategoryBooks({ id: "missing-cat" })).rejects.toThrow(expected.categoryNotFound);
      await expect(api.createCategory({ name: "Any" })).rejects.toThrow(expected.categoryForbidden);
      await expect(api.createBooklist({ title: "Any", kind: "PERSONAL", visibility: "PRIVATE" })).rejects.toThrow(
        expected.authRequired,
      );
      await expect(api.getBooklist("missing-list")).rejects.toThrow(expected.booklistNotFound);
      await expect(api.getDisplayBook("missing-book")).rejects.toThrow(expected.displayNotPublic);
      await expect(api.getBook("missing-book")).rejects.toThrow(expected.bookNotFound);
      await expect(api.getBookMetadata("missing-book")).rejects.toThrow(expected.bookNotFound);
      await expect(api.addDisplayBook("missing-book", 999)).rejects.toThrow(expected.displayChanged);
      await expect(api.addDisplayBook("missing-book", 0)).rejects.toThrow(expected.displayUnavailable);

      signInDemo("MEMBER");
      await expect(api.createBooklist({ title: "Official", kind: "OFFICIAL", visibility: "PUBLIC" })).rejects.toThrow(
        expected.officialForbidden,
      );
      await expect(api.updateBooklist("booklist-autumn", { title: "X", visibility: "PUBLIC", revision: 0 })).rejects.toThrow(
        expected.booklistEditForbidden,
      );
      await expect(api.deleteBooklist("booklist-autumn", 0)).rejects.toThrow(expected.booklistDeleteForbidden);

      signInDemo("OWNER");
      await expect(api.createCategory({ name: "文学与叙事" })).rejects.toThrow(expected.categoryExists);
      await expect(api.reorderCategories(["only-one"])).rejects.toThrow(expected.categoryChanged);
      await expect(api.createBooklist({ title: "秋日慢读", kind: "OFFICIAL", visibility: "PUBLIC" })).rejects.toThrow(
        expected.booklistTitleExists,
      );
      await expect(api.updateBooklist("booklist-autumn", { title: "X", visibility: "PUBLIC", revision: 99 })).rejects.toThrow(
        expected.booklistChanged,
      );
      await expect(api.addBooklistBooks("booklist-autumn", ["non-public-book"], 0)).rejects.toThrow(
        expected.booklistPublicOnly,
      );
    }
  });

  it("applies active locale for demo category/booklist filtering and sorting", async () => {
    setActiveLocale("en");
    const categories = await api.listCategories({ q: "Literature" });
    expect(categories.items.some((item) => item.id === "category-literature")).toBe(true);

    const allCategories = await api.listCategories();
    expect(allCategories.items.length).toBeGreaterThan(0);
    for (const item of allCategories.items) {
      expect(item.name).not.toMatch(/[\u4e00-\u9fff]/);
      expect(item.description ?? "").not.toMatch(/[\u4e00-\u9fff]/);
    }

    const sortedBooks = await api.listCategoryBooks({ id: "category-literature", sort: "title" });
    expect(sortedBooks.items.length).toBeGreaterThan(0);

    const booklists = await api.listBooklists({ q: "Autumn" });
    expect(booklists.items.some((item) => item.id === "booklist-autumn")).toBe(true);

    const allBooklists = await api.listBooklists();
    expect(allBooklists.items.length).toBeGreaterThan(0);
    for (const item of allBooklists.items) {
      expect(item.title).not.toMatch(/[\u4e00-\u9fff]/);
      expect(item.description ?? "").not.toMatch(/[\u4e00-\u9fff]/);
      expect(item.ownerDisplayName ?? "").not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it("projects localized demo books, users, recycle bin, site defaults, AI providers, and library roots by locale", async () => {
    const { getDemoBooks, getDemoChapter, getDemoRecycleBin, getDemoUsers } = await import("../data/demo");
    expect(getDemoBooks("zh-CN")[0].title).toBe("山川与灯火");
    expect(getDemoBooks("en")[0].title).toBe("Mountains and Lanterns");
    expect(getDemoUsers("en")[1].displayName).toBe("Library Curator");
    expect(getDemoRecycleBin("en")[0].bookTitle).toBe("Letters of Sound");
    expect(getDemoChapter("en")[0]).toContain("river surface darkened first");

    setActiveLocale("en");
    signInDemo("OWNER");
    const roots = await api.listLibraryRoots();
    expect(roots.map((root) => root.name)).toEqual(["Family Library", "Book Archive"]);
    const users = await api.listUsers();
    expect(users.find((u) => u.id === "user-admin")?.displayName).toBe("Library Curator");
    const trashed = await api.listRecycleBin();
    expect(trashed[0].bookTitle).toBe("Letters of Sound");
    const site = await api.siteSettings();
    expect(site.tagline).toBe("Digital Library");
    const ai = await api.getAiSettings();
    expect(ai.providers.find((p) => p.id === "zhipu")?.label).toBe("Zhipu AI");
  });

  it("localizes DisplayBook returned by addDisplayBook when active locale is en", async () => {
    setActiveLocale("en");
    const listed = await api.listDisplayBooks();
    await api.removeDisplayBook("book-1", listed.revision);
    const added = await api.addDisplayBook("book-1", listed.revision + 1);
    expect(added.title).toBe("Mountains and Lanterns");
  });
});
