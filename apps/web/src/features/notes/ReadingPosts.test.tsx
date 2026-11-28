import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { SiteLanguageMenu } from "../../components/SiteLanguageMenu";
import { demoBooks, getDemoBooks } from "../../data/demo";
import { getActiveLocale } from "../../i18n/active-locale";
import { TestProviders } from "../../test/TestProviders";
import { articleNotesApi } from "./api";
import { articles } from "../content/api";
import { ReadingNotesPage } from "../../pages/ReadingNotesPage";
import { PostEditor, ReadingPostPage } from "./ReadingPosts";
import { readingPosts, type PostFilter, type ReadingPost } from "./posts-api";

vi.mock("../content/MarkdownEditor", async () => {
  const React = await import("react");
  return { MarkdownEditor: ({ value, onChange, label, disabled }: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean }) => React.createElement("textarea", { "aria-label": label, value, disabled, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => onChange(event.target.value) }) };
});

const saved: ReadingPost = { id: "post-1", kind: "BOOK", sourceId: demoBooks[0].id, sourceTitle: demoBooks[0].title, userId: "user-owner", authorName: "林", title: "书页之后", markdown: "## 思考\n\n- 延伸阅读\n\n| 要点 | 记录 |\n| --- | --- |\n| 一 | 二 |", excerpt: "阅读后的思考", visibility: "PRIVATE", revision: 2, createdAt: "2026-10-22T03:00:00Z", updatedAt: "2026-10-22T03:00:00Z" };

beforeEach(() => {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({ id: "user-owner", username: "owner", displayName: "林", role: "OWNER", mustChangePassword: false }));
  vi.spyOn(readingPosts, "list").mockResolvedValue({ items: [saved], nextCursor: null });
  vi.spyOn(readingPosts, "get").mockResolvedValue(saved);
  vi.spyOn(readingPosts, "create").mockResolvedValue(saved);
  vi.spyOn(readingPosts, "update").mockResolvedValue({ ...saved, revision: 3 });
  vi.spyOn(api, "listBooks").mockResolvedValue({ items: [demoBooks[0]] });
  vi.spyOn(articles, "list").mockResolvedValue([]);
  vi.spyOn(articleNotesApi, "list").mockResolvedValue([]);
  vi.spyOn(api, "listAnnotations").mockResolvedValue([]);
  vi.spyOn(api, "listAnnotationBooks").mockResolvedValue({ items: [] });
  vi.spyOn(api, "getBook").mockResolvedValue(demoBooks[0]);
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("reading posts", () => {
  it.each(["BOOK", "ARTICLE"] as const)("limits AI writing assistance to book posts (%s)", async kind => {
    render(<TestProviders><PostEditor initialKind={kind} initialSourceId="source-one" sourceTitle="当前来源" onClose={vi.fn()} onSaved={vi.fn()} /></TestProviders>);
    expect(await screen.findByRole("textbox", { name: "随笔正文" })).toBeInTheDocument();
    if (kind === "BOOK") expect(screen.getByRole("button", { name: "AI 写作辅助" })).toBeInTheDocument();
    else expect(screen.queryByRole("button", { name: "AI 写作辅助" })).not.toBeInTheDocument();
  });

  it.each<PostFilter>(["BOOK", "ARTICLE", "ALL"])("loads only the requested %s collection and retains independent detail URLs", async kind => {
    const titles: Record<PostFilter, string> = { BOOK: "书籍笔记", ARTICLE: "文章笔记", ALL: "阅读笔记" };
    render(<TestProviders initialPath={`/annotations/${kind.toLowerCase()}?view=posts`}><ReadingNotesPage kind={kind} /></TestProviders>);
    expect(screen.getByRole("heading", { name: titles[kind], level: 1 })).toBeInTheDocument();
    expect(await screen.findByText("书页之后")).toBeInTheDocument();
    expect(screen.getAllByRole("link").some(link => link.getAttribute("href") === "/annotations/posts/book/post-1")).toBe(true);
    expect(readingPosts.list).toHaveBeenCalledWith(kind, undefined);
    expect(screen.queryByRole("button", { name: "阅读批注" })).not.toBeInTheDocument();
    if (kind === "ALL") expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    else expect(screen.getByRole("tab", { name: "阅读随笔", selected: true })).toBeInTheDocument();

  });

  it("does not show a source-note return action on the posts tab when a stale selection parameter remains", async () => {
    render(<TestProviders initialPath={`/annotations/books?view=posts&bookId=${saved.sourceId}`}><ReadingNotesPage kind="BOOK" /></TestProviders>);

    expect(await screen.findByText(saved.title)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "返回阅读笔记" })).not.toBeInTheDocument();
  });

  it("creates a private book post from the editable Markdown canvas without writing to annotations", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<TestProviders><PostEditor initialKind="BOOK" onClose={vi.fn()} onSaved={onSaved} /></TestProviders>);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "关联书籍" })).toBeEnabled());
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "关联书籍" }));
    fireEvent.click(await screen.findByText(demoBooks[0].title));
    fireEvent.change(screen.getByRole("textbox", { name: "标题" }), { target: { value: "我的随笔" } });
    const editor = await screen.findByRole("textbox", { name: "随笔正文" });
    await user.click(editor);
    await user.type(editor, "我的阅读想法");
    expect(screen.queryByRole("button", { name: "预览" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存随笔" }));
    await waitFor(() => expect(readingPosts.create).toHaveBeenCalledWith(expect.objectContaining({ kind: "BOOK", sourceId: demoBooks[0].id, title: "我的随笔", markdown: expect.stringContaining("我的阅读想法"), visibility: "PRIVATE" })));
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it("keeps the source and unsaved Markdown while switching fullscreen", async () => {
    const user = userEvent.setup();
    render(<TestProviders><PostEditor initialKind="ARTICLE" initialSourceId="article-1" sourceTitle="来源文章" onClose={vi.fn()} onSaved={vi.fn()} /></TestProviders>);
    expect(screen.getByText("来源：文章 · 来源文章")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "关联书籍" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "标题" }), { target: { value: "文章读后感" } });
    const editor = await screen.findByRole("textbox", { name: "随笔正文" });
    await user.click(editor);
    await user.type(editor, "正文内容");
    fireEvent.click(screen.getByRole("button", { name: "全屏" }));
    expect(screen.getByRole("button", { name: "退出全屏", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "随笔正文" })).toHaveTextContent("正文内容");
    fireEvent.click(screen.getByRole("button", { name: "退出全屏" }));
    expect(screen.getByRole("textbox", { name: "随笔正文" })).toHaveTextContent("正文内容");
    fireEvent.click(screen.getByRole("button", { name: "保存随笔" }));
    await waitFor(() => expect(readingPosts.create).toHaveBeenCalledWith(expect.objectContaining({ kind: "ARTICLE", sourceId: "article-1", title: "文章读后感" })));
  });

  it("keeps an edited draft intact after a revision conflict", async () => {
    const user = userEvent.setup();
    vi.mocked(readingPosts.update).mockRejectedValue(new Error("随笔已在其他页面更新"));
    render(<TestProviders><PostEditor saved={saved} initialKind="BOOK" onClose={vi.fn()} onSaved={vi.fn()} /></TestProviders>);
    const editor = await screen.findByRole("textbox", { name: "随笔正文" });
    await user.click(editor);
    await user.keyboard("{Control>}a{/Control}");
    await user.type(editor, "尚未保存的新想法");
    fireEvent.click(screen.getByRole("button", { name: "保存随笔" }));
    expect(await screen.findByText("随笔已在其他页面更新")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "随笔正文" })).toHaveTextContent("尚未保存的新想法");
    expect(readingPosts.update).toHaveBeenCalledWith(saved, expect.objectContaining({ markdown: expect.stringContaining("尚未保存的新想法") }));
    expect(api.listBooks).not.toHaveBeenCalled();
  });

  it("renders a standalone Markdown detail and hides edit for another author's shared post", async () => {
    vi.mocked(readingPosts.get).mockResolvedValue({ ...saved, userId: "another-reader", visibility: "LIBRARY" });
    render(<TestProviders initialPath="/annotations/posts/book/post-1"><Routes><Route path="/annotations/posts/:kind/:postId" element={<ReadingPostPage />} /></Routes></TestProviders>);
    expect(await screen.findByRole("heading", { name: saved.title, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "随笔正文" }).querySelector("table")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^编辑$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: saved.sourceTitle })).toHaveAttribute("href", `/library/books/${saved.sourceId}`);
    expect(screen.getAllByRole("link", { name: "返回阅读笔记" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "返回阅读笔记" })).toHaveAttribute("href", "/annotations/books?view=posts");
  });

  it("keeps the page-level return during loading and sends failures to the notes overview", async () => {
    let resolvePost!: (post: ReadingPost) => void;
    vi.mocked(readingPosts.get).mockReturnValueOnce(new Promise<ReadingPost>(resolve => { resolvePost = resolve; }));
    const loadingView = render(<TestProviders initialPath="/annotations/posts/book/post-1"><Routes><Route path="/annotations/posts/:kind/:postId" element={<ReadingPostPage />} /></Routes></TestProviders>);
    expect(screen.getByRole("link", { name: "返回阅读笔记" })).toHaveAttribute("href", "/annotations/books?view=posts");
    resolvePost(saved);
    expect(await screen.findByRole("heading", { name: saved.title, level: 1 })).toBeInTheDocument();
    loadingView.unmount();

    vi.mocked(readingPosts.get).mockRejectedValueOnce(new Error("offline"));
    render(<TestProviders initialPath="/annotations/posts/book/post-1"><Routes><Route path="/annotations/posts/:kind/:postId" element={<ReadingPostPage />} /></Routes></TestProviders>);
    expect(await screen.findByRole("heading", { name: "无法读取随笔" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "返回阅读笔记" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "返回阅读笔记" })).toHaveAttribute("href", "/annotations");
  });

  it("suppresses book lookups for both zh-CN and en unavailable-source sentinels and exposes canonical post labels", async () => {
    const { getPostLabels, postLabels } = await import("./posts-api");
    expect(postLabels.ALL).toBe("阅读笔记");
    expect(getPostLabels("zh-CN")).toEqual({ ALL: "阅读笔记", BOOK: "书籍", ARTICLE: "文章" });
    expect(getPostLabels("en")).toEqual({ ALL: "Reading Notes", BOOK: "Book", ARTICLE: "Article" });

    const getBook = vi.spyOn(api, "getBook");
    vi.mocked(readingPosts.list).mockResolvedValue({
      items: [
        { ...saved, id: "post-zh-unavail", sourceId: "missing-1", sourceTitle: "原文不可用" },
        { ...saved, id: "post-en-unavail", sourceId: "missing-2", sourceTitle: "Source unavailable" },
      ],
      nextCursor: null,
    });
    render(<TestProviders locale="en"><ReadingNotesPage kind="BOOK" /></TestProviders>);
    fireEvent.click(screen.getByRole("tab", { name: "Reading Posts" }));
    expect(await screen.findAllByText(/Book · (原文不可用|Source unavailable)/)).toHaveLength(2);
    expect(getBook).not.toHaveBeenCalled();
  });

  it("refetches ReadingPosts when switching locale live", async () => {
    vi.mocked(readingPosts.list).mockImplementation(async () => ({
      items: [{ ...saved, sourceId: "missing-1", sourceTitle: getActiveLocale() === "en" ? "Source unavailable" : "原文不可用" }],
      nextCursor: null,
    }));

    render(<TestProviders initialPath="/annotations/books?view=posts"><SiteLanguageMenu /><ReadingNotesPage kind="BOOK" /></TestProviders>);
    expect(await screen.findByText("书籍 · 原文不可用")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    expect(await screen.findByText("Book · Source unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/原文不可用/)).not.toBeInTheDocument();
  });

  it("refetches ReadingPostPage when switching locale live", async () => {
    vi.mocked(readingPosts.get).mockImplementation(async () => ({
      ...saved,
      sourceId: "missing-1",
      sourceTitle: getActiveLocale() === "en" ? "Source unavailable" : "原文不可用",
    }));

    render(
      <TestProviders initialPath="/annotations/posts/book/post-1">
        <SiteLanguageMenu />
        <Routes><Route path="/annotations/posts/:kind/:postId" element={<ReadingPostPage />} /></Routes>
      </TestProviders>,
    );
    expect(await screen.findByRole("link", { name: "原文不可用" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    expect(await screen.findByRole("link", { name: "Source unavailable" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "原文不可用" })).not.toBeInTheDocument();
  });

  it("refetches PostEditor source books when switching locale live", async () => {
    vi.mocked(api.listBooks).mockImplementation(async () => ({ items: [getDemoBooks(getActiveLocale())[0]] }));

    render(<TestProviders><SiteLanguageMenu /><PostEditor initialKind="BOOK" onClose={vi.fn()} onSaved={vi.fn()} /></TestProviders>);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "关联书籍" })).toBeEnabled());
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "关联书籍" }));
    expect(await screen.findByText("山川与灯火")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Related Book" })).toBeEnabled());
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Related Book" }));
    expect(await screen.findByText("Mountains and Lanterns")).toBeInTheDocument();
  });
});
