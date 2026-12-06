// 覆盖乐观保存、自动写回与重命名、文件冲突确认与重置封面取消，区分普通资料保存和文件冲突处理。
// Covers optimistic saves, auto write-back/rename, conflict confirmation, and cancelled cover resets.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Book, BookKnowledgeDraft, BookMetadata, ReadingOverview } from "../domain/types";
import { api, ApiRequestError } from "../api/client";
import * as permissionHooks from "../auth/permissions";
import { demoBooks } from "../data/demo";
import { TestProviders } from "../test/TestProviders";
import { useI18n } from "../i18n/I18nContext";
import { BookMetadataEditor } from "./BookMetadataEditor";

function CacheFixture({ capture }: { capture: (client: QueryClient) => void }) {
  const client = useQueryClient();
  useEffect(() => {
    capture(client);
    const book = demoBooks[0];
    client.setQueryData(["books", "catalog"], { pages: [{ items: [book] }], pageParams: [undefined] });
    client.setQueryData(["books", "overview"], {
      today: "2026-10-22",
      featuredBook: book,
      recentReading: [{ book, position: { bookId: book.id, locator: "pdf:page=12", progress: 0.2 } }],
      stats: { weekStart: "2026-10-19", weekEnd: "2026-10-25", totalSeconds: 0, previousWeekSeconds: 0, days: [] },
    } satisfies ReadingOverview);
  }, [capture, client]);
  return null;
}

function MetadataConsumerCacheFixture({ capture }: { capture: (client: QueryClient) => void }) {
  const client = useQueryClient();
  useEffect(() => {
    capture(client);
    const book = demoBooks[0];
    const summary = {
      id: book.id,
      title: book.title,
      author: book.author,
      description: book.description,
      format: book.format,
      coverUrl: book.coverUrl,
      available: true,
      addedAt: "2026-10-22",
    };
    client.setQueryData(["book", book.id, "owner"], book);
    client.setQueryData(["booklists", "owner", ""], { items: [{ id: "list-1", previewBooks: [summary] }] });
    client.setQueryData(["booklist-books", "list-1", "owner", "", "ALL"], { pages: [{ items: [summary] }], pageParams: [undefined] });
  }, [capture, client]);
  return null;
}

function MutableBookMetadataEditor({ capture }: { capture: (updateBook: (book: Book) => void) => void }) {
  const [book, setBook] = useState<Book>(demoBooks[0]);
  useEffect(() => capture(setBook), [capture]);
  return <BookMetadataEditor book={book} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} />;
}

describe("BookMetadataEditor", () => {
  beforeEach(() => sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id: "owner",
    username: "owner",
    displayName: "站点所有者",
    role: "OWNER",
    mustChangePassword: false,
  })));
  afterEach(() => vi.restoreAllMocks());

  it("uses the shared detail form with exact labels, bottom actions, and no deprecated controls", async () => {
    render(
      <TestProviders>
        <BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} />
      </TestProviders>,
    );

    const title = await screen.findByRole("textbox", { name: "书名" });
    expect(title).toHaveValue(demoBooks[0].title);
    expect(title.tagName).toBe("TEXTAREA");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const cover = screen.getByRole("img", { name: "当前书籍封面" });
    expect(Boolean(cover.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    const authors = screen.getByRole("textbox", { name: "作者" });
    const save = screen.getByRole("button", { name: "保存" });
    const bibliography = screen.getByRole("region", { name: "书目资料" });
    expect(bibliography).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "保存" })).toHaveLength(1);
    expect(Boolean(authors.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    for (const label of ["副标题", "译者", "出版社", "出版日期"]) {
      expect(screen.getByRole("textbox", { name: label })).toBeInTheDocument();
    }
    expect(within(bibliography).getByRole("combobox", { name: "语言" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("combobox", { name: "丛书" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("spinbutton", { name: "丛书/系列编号" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("combobox", { name: "标签" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("combobox", { name: "学科分类" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("group", { name: "书号" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("button", { name: "添加书号" })).toBeInTheDocument();
    expect(within(bibliography).getAllByRole("radio")).toHaveLength(5);

    expect(screen.getByRole("combobox", { name: "知识条目" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "知识条目" })).toBeInTheDocument();
    const description = screen.getByRole("textbox", { name: "简介" });
    expect(description).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "简介" })).toBeInTheDocument();
    expect(Boolean(description.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // Deprecated fields and manual file controls must be absent.
    expect(screen.queryByRole("textbox", { name: "作者简介" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "作者介绍" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "目录" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "公开展示" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /同时写回/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重命名原文件" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重命名源文件" })).not.toBeInTheDocument();
  });

  it("waits for a detail save to succeed, updates book and booklist caches, and sends automatic writeBack", async () => {
    let client: QueryClient | undefined;
    let resolveSave: ((value: Awaited<ReturnType<typeof api.updateBookMetadata>>) => void) | undefined;
    const original = await api.getBookMetadata(demoBooks[0].id);
    const metadata: BookMetadata = {
      ...original,
      sources: { ...original.sources },
    };
    vi.spyOn(api, "getBookMetadata").mockResolvedValue(metadata);
    const saveRequest = vi.spyOn(api, "updateBookMetadata").mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve; }));
    const close = vi.fn();
    const saved = vi.fn();
    render(
      <TestProviders>
        <MetadataConsumerCacheFixture capture={(value) => { client = value; }} />
        <BookMetadataEditor
          book={demoBooks[0]}
          layout="detail"
          onClose={close}
          onCompleted={vi.fn()}
          onSavedImmediately={saved}
          onSaveFailed={vi.fn()}
        />
      </TestProviders>,
    );

    await screen.findByDisplayValue(demoBooks[0].title);
    expect(screen.getAllByRole("button", { name: "保存" })).toHaveLength(1);
    fireEvent.change(screen.getByRole("textbox", { name: "书名" }), { target: { value: "详情新标题" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(close).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    await waitFor(() => expect(saveRequest).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({
      manualFields: ["title"],
      writeBack: true,
      confirmFileConflicts: false,
    })));
    expect(client!.getQueryData<Book>(["book", demoBooks[0].id, "owner"])?.title).toBe("详情新标题");

    resolveSave?.({ metadata: { ...metadata, title: "详情新标题", sources: { ...metadata.sources, title: "MANUAL" } } });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(saved).toHaveBeenCalledWith("书籍展示信息已保存");
    expect(client!.getQueryData<Book>(["book", demoBooks[0].id, "owner"])?.title).toBe("详情新标题");
    expect(client!.getQueryData<{ items: { previewBooks: { title: string }[] }[] }>(["booklists", "owner", ""])?.items[0].previewBooks[0].title).toBe("详情新标题");
    expect(client!.getQueryData<{ pages: { items: { title: string }[] }[] }>(["booklist-books", "list-1", "owner", "", "ALL"])?.pages[0].items[0].title).toBe("详情新标题");
  });

  it("persists multi-entry 书号, 5-star 评分, 丛书, 副标题, 译者, 丛书/系列编号, and plain-text 简介, and validates incomplete 书号", async () => {
    const original = await api.getBookMetadata(demoBooks[0].id);
    const metadata: BookMetadata = {
      ...original,
      isbn: "978-7-100-00001-7",
      identifiers: undefined,
      rating: 3,
      series: "旧丛书",
      seriesIndex: 1,
    };
    vi.spyOn(api, "getBookMetadata").mockResolvedValue(metadata);
    const save = vi.spyOn(api, "updateBookMetadata").mockResolvedValue({
      metadata: {
        ...metadata,
        subtitle: "修订副标题",
        translators: ["译者甲"],
        identifiers: [
          { type: "ISBN", value: "978-7-100-00001-7" },
          { type: "DOI", value: "10.1000/humite" },
        ],
        rating: 5,
        seriesIndex: 4,
        description: "新简介\n\n要点说明",
      },
    });

    render(
      <TestProviders>
        <BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} />
      </TestProviders>,
    );

    expect(await screen.findByDisplayValue("978-7-100-00001-7")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "类型" })).toHaveValue("ISBN");

    // Add a second identifier and trigger validation error on incomplete row
    fireEvent.click(screen.getByRole("button", { name: "添加书号" }));
    const typeInputs = screen.getAllByRole("textbox", { name: "类型" });
    const valueInputs = screen.getAllByRole("textbox", { name: "编号" });
    fireEvent.change(typeInputs[1]!, { target: { value: "DOI" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findAllByText("请完整填写书号的类型和编号，或移除未填完整的条目。")).not.toHaveLength(0);
    expect(save).not.toHaveBeenCalled();

    fireEvent.change(valueInputs[1]!, { target: { value: "10.1000/humite" } });
    fireEvent.change(screen.getByRole("textbox", { name: "副标题" }), { target: { value: "修订副标题" } });
    fireEvent.change(screen.getByRole("textbox", { name: "译者" }), { target: { value: "译者甲" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "丛书/系列编号" }), { target: { value: "4" } });
    fireEvent.change(screen.getByRole("textbox", { name: "简介" }), { target: { value: "新简介\n\n要点说明" } });
    const bibliography = screen.getByRole("region", { name: "书目资料" });
    fireEvent.click(within(bibliography).getAllByRole("radio")[4]!);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({
      subtitle: "修订副标题",
      translators: ["译者甲"],
      isbn: "978-7-100-00001-7",
      identifiers: [
        { type: "ISBN", value: "978-7-100-00001-7" },
        { type: "DOI", value: "10.1000/humite" },
      ],
      rating: 5,
      seriesIndex: 4,
      description: "新简介\n\n要点说明",
      writeBack: true,
      confirmFileConflicts: false,
      manualFields: expect.arrayContaining(["subtitle", "translators", "identifiers", "rating", "description", "seriesIndex"]),
    })));
  });

  it("sets writeBack=false when user lacks library.files permission", async () => {
    const usePermissions = permissionHooks.usePermissions;
    vi.spyOn(permissionHooks, "usePermissions").mockImplementation(() => {
      const permissions = usePermissions();
      return { ...permissions, can: (code) => code !== "library.files" && permissions.can(code) };
    });
    const original = await api.getBookMetadata(demoBooks[0].id);
    const save = vi.spyOn(api, "updateBookMetadata").mockResolvedValue({ metadata: { ...original, title: "仅库内保存" } });

    render(
      <TestProviders>
        <BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} />
      </TestProviders>,
    );

    fireEvent.change(await screen.findByRole("textbox", { name: "书名" }), { target: { value: "仅库内保存" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({
      title: "仅库内保存",
      writeBack: false,
      confirmFileConflicts: false,
    })));
  });

  it("rolls back caches, keeps draft, and prompts on 409 file conflict before confirming with confirmFileConflicts=true", async () => {
    let client: QueryClient | undefined;
    const original = await api.getBookMetadata(demoBooks[0].id);
    vi.spyOn(api, "getBookMetadata").mockResolvedValue(original);
    const save = vi.spyOn(api, "updateBookMetadata")
      .mockRejectedValueOnce(new ApiRequestError(
        "目标文件已存在",
        409,
        "FILE_OPERATION_CONFLICT",
        undefined,
        undefined,
        undefined,
        [{ code: "TARGET_EXISTS", message: "目标文件已存在，重命名将跳过", path: "顾远/冲突目标.epub" }],
      ));
    const close = vi.fn();
    const saved = vi.fn();
    const failed = vi.fn();

    render(
      <TestProviders>
        <CacheFixture capture={(value) => { client = value; }} />
        <BookMetadataEditor book={demoBooks[0]} onClose={close} onCompleted={vi.fn()} onSavedImmediately={saved} onSaveFailed={failed} />
      </TestProviders>,
    );

    const titleInput = await screen.findByRole("textbox", { name: "书名" });
    fireEvent.change(titleInput, { target: { value: "冲突后的新书名" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    const dialog = await screen.findByRole("dialog", { name: "检测到文件冲突" });
    expect(within(dialog).getByText("目标文件已存在，重命名将跳过")).toBeInTheDocument();
    expect(within(dialog).getByText("顾远/冲突目标.epub")).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({
      title: "冲突后的新书名",
      writeBack: true,
      confirmFileConflicts: false,
    }));
    // Optimistic caches must be rolled back while draft stays untouched.
    expect(client!.getQueryData<ReadingOverview>(["books", "overview"])!.featuredBook?.title).toBe(demoBooks[0].title);
    expect(screen.getByRole("textbox", { name: "书名" })).toHaveValue("冲突后的新书名");
    expect(close).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();

    // Cancelling conflict prompt keeps draft and does not confirm save.
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "检测到文件冲突" })).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "书名" })).toHaveValue("冲突后的新书名");
    expect(save).toHaveBeenCalledTimes(1);

    // Re-trigger via reject -> confirm proceeds with confirmFileConflicts: true.
    save.mockRejectedValueOnce(new ApiRequestError(
      "写回受保护",
      409,
      "FILE_OPERATION_CONFLICT",
      undefined,
      undefined,
      undefined,
      [{ code: "WRITEBACK_PROTECTED", message: "PDF 已加密保护", path: "顾远/保护.pdf" }],
    )).mockResolvedValueOnce({ metadata: { ...original, title: "冲突后的新书名" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const secondDialog = await screen.findByRole("dialog", { name: "检测到文件冲突" });
    expect(within(secondDialog).getByText("PDF 已加密保护")).toBeInTheDocument();
    fireEvent.click(within(secondDialog).getByRole("button", { name: "确认继续" }));

    await waitFor(() => expect(save).toHaveBeenLastCalledWith(demoBooks[0], expect.objectContaining({
      title: "冲突后的新书名",
      writeBack: true,
      confirmFileConflicts: true,
    })));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(saved).toHaveBeenCalledWith("书籍展示信息已保存");
  });

  it("persists evidence-backed knowledge-entry changes in the metadata save", async () => {
    const original = await api.getBookMetadata(demoBooks[0].id);
    const existing = { name: "已有知识条目", quote: "现有的原文证据。", locator: "page:1" };
    const removed = { name: "准备删除", quote: "另一段原文证据。", locator: "page:2" };
    const initialDraft: BookKnowledgeDraft = { points: [existing, removed], fingerprint: "sha256:book", sampledSections: 2, totalSections: 6 };
    const savedDraft: BookKnowledgeDraft = { ...initialDraft, points: [removed] };
    vi.spyOn(api, "getBookMetadata").mockResolvedValue(original);
    vi.spyOn(api, "getBookKnowledge").mockResolvedValue(initialDraft);
    const save = vi.spyOn(api, "updateBookMetadata").mockResolvedValue({ metadata: { ...original, knowledgeDraft: savedDraft } });
    render(<TestProviders><BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} /></TestProviders>);

    await screen.findByText(existing.name);
    const knowledgeSelect = screen.getByRole("combobox", { name: "知识条目" }).closest(".ant-select")!;
    const existingChip = [...knowledgeSelect.querySelectorAll(".ant-select-selection-item")].find((item) => item.textContent?.includes(existing.name));
    const remove = existingChip?.querySelector(".ant-select-selection-item-remove");
    expect(remove).toBeTruthy();
    fireEvent.mouseDown(remove!);
    fireEvent.click(remove!);
    await waitFor(() => expect(screen.queryByText(existing.name)).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({ knowledgeDraft: savedDraft })));
  });

  it.each(["page", "detail"] as const)("keeps the %s draft and shows a persistent local error when persistence fails", async (layout) => {
    const rejectSave = vi.spyOn(api, "updateBookMetadata").mockRejectedValueOnce(new Error("保存失败"));
    const close = vi.fn();
    const saved = vi.fn();
    const failed = vi.fn();
    render(
      <TestProviders>
        <BookMetadataEditor book={demoBooks[0]} layout={layout} onClose={close} onCompleted={vi.fn()} onSavedImmediately={saved} onSaveFailed={failed} />
      </TestProviders>,
    );

    await screen.findByDisplayValue(demoBooks[0].title);
    fireEvent.change(screen.getByRole("textbox", { name: "书名" }), { target: { value: "保留的详情草稿" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("保存失败");

    expect(rejectSave).toHaveBeenCalledOnce();
    expect(screen.getByRole("textbox", { name: "书名" })).toHaveValue("保留的详情草稿");
    expect(close).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledWith("元数据保存失败，已恢复原内容：保存失败");
  });

  it("cancels detail editing without calling the metadata API", async () => {
    const save = vi.spyOn(api, "updateBookMetadata");
    const close = vi.fn();
    render(
      <TestProviders>
        <BookMetadataEditor book={demoBooks[0]} layout="detail" onClose={close} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} />
      </TestProviders>,
    );

    await screen.findByDisplayValue(demoBooks[0].title);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(close).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  it("preserves an unsaved metadata draft when the same book refreshes with a new file path", async () => {
    let updateBook: ((book: Book) => void) | undefined;
    const capture = (update: (book: Book) => void) => { updateBook = update; };
    render(<TestProviders><MutableBookMetadataEditor capture={capture} /></TestProviders>);

    const titleInput = await screen.findByRole("textbox", { name: "书名" });
    fireEvent.change(titleInput, { target: { value: "未保存的书名草稿" } });
    act(() => updateBook?.({ ...demoBooks[0], relativePath: "顾远/新文件名.epub" }));

    expect(screen.getByRole("textbox", { name: "书名" })).toHaveValue("未保存的书名草稿");
  });

  it("waits for an ordinary metadata edit to persist before reporting success and closing", async () => {
    let resolveUpdate: ((value: Awaited<ReturnType<typeof api.updateBookMetadata>>) => void) | undefined;
    const updateMetadata = vi.spyOn(api, "updateBookMetadata").mockImplementationOnce(() => new Promise((resolve) => {
      resolveUpdate = resolve;
    }));
    const savedImmediately = vi.fn();
    const failed = vi.fn();
    const closed = vi.fn();
    render(
      <TestProviders>
        <BookMetadataEditor
          book={demoBooks[0]}
          onClose={closed}
          onCompleted={vi.fn()}
          onSavedImmediately={savedImmediately}
          onSaveFailed={failed}
        />
      </TestProviders>,
    );

    const titleInput = await screen.findByDisplayValue(demoBooks[0].title);
    fireEvent.change(titleInput, { target: { value: "即时标题" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(updateMetadata).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({ manualFields: ["title"] }));
    expect(savedImmediately).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    resolveUpdate?.({
      metadata: {
        id: demoBooks[0].id,
        title: "即时标题",
        authors: [demoBooks[0].author],
        translators: [],
        description: demoBooks[0].description,
        tags: demoBooks[0].tags,
        sources: {},
      },
    });
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(savedImmediately).toHaveBeenCalledWith("书籍展示信息已保存");
  });

  it("updates overview book metadata alongside catalog caches and rolls both back after failure", async () => {
    let client: QueryClient | undefined;
    let rejectSave: ((reason: Error) => void) | undefined;
    const capture = (value: QueryClient) => { client = value; };
    vi.spyOn(api, "updateBookMetadata").mockImplementationOnce(() => new Promise((_, reject) => { rejectSave = reject; }));
    const failed = vi.fn();
    render(
      <TestProviders>
        <CacheFixture capture={capture} />
        <BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={failed} />
      </TestProviders>,
    );
    await screen.findByDisplayValue(demoBooks[0].title);
    fireEvent.change(screen.getByRole("textbox", { name: "书名" }), { target: { value: "更新书名" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const optimistic = client!.getQueryData<ReadingOverview>(["books", "overview"])!;
    expect(optimistic.featuredBook?.title).toBe("更新书名");
    expect(optimistic.recentReading[0].book.title).toBe("更新书名");
    expect(optimistic.recentReading[0].position.locator).toBe("pdf:page=12");
    rejectSave!(new Error("save failed"));
    await waitFor(() => expect(failed).toHaveBeenCalled());
    expect(client!.getQueryData<ReadingOverview>(["books", "overview"])!.featuredBook?.title).toBe(demoBooks[0].title);
    expect(client!.getQueryData<{ pages: { items: typeof demoBooks }[] }>(["books", "catalog"])!.pages[0].items[0].title).toBe(demoBooks[0].title);
  });

  it("requires confirmation before restoring the cover and leaves cancellation untouched", async () => {
    const reset = vi.spyOn(api, "resetBookCover").mockResolvedValue();
    render(<TestProviders><BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} /></TestProviders>);
    await screen.findByDisplayValue(demoBooks[0].title);
    fireEvent.click(screen.getByRole("button", { name: "恢复默认封面" }));
    expect(screen.getByRole("dialog", { name: "恢复默认封面？" })).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog", { name: "恢复默认封面？" })).getByRole("button", { name: "取消" }));
    expect(reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "恢复默认封面" }));
    fireEvent.click(screen.getByRole("button", { name: "确认恢复" }));
    await waitFor(() => expect(reset).toHaveBeenCalledExactlyOnceWith(demoBooks[0].id));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "恢复默认封面？" })).not.toBeInTheDocument());
  });

  it("preserves deep subject codes during unrelated edits and saves updated description explicitly", async () => {
    const original = await api.getBookMetadata(demoBooks[0].id);
    vi.spyOn(api, "getBookMetadata").mockResolvedValue({ ...original, subjectCodes: ["RNKH2"], description: "旧简介" });
    const save = vi.spyOn(api, "updateBookMetadata").mockResolvedValue({ metadata: original });
    render(<TestProviders><BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} /></TestProviders>);
    const description = await screen.findByDisplayValue("旧简介");
    fireEvent.change(description, { target: { value: "新的简介" } });
    expect(screen.queryByRole("textbox", { name: "目录" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "作者简介" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({
      subjectCodes: ["RNKH2"],
      description: "新的简介",
      manualFields: ["description"],
    })));
  });

  it("re-formats unedited authors, translators, and tags listSeparator when switching locale live while keeping edited fields intact", async () => {
    const original = await api.getBookMetadata(demoBooks[0].id);
    vi.spyOn(api, "getBookMetadata").mockResolvedValue({
      ...original,
      title: "Mountains and Lanterns",
      authors: ["Gu Yuan", "Lin Qichi"],
      translators: ["Translator A", "Translator B"],
      tags: ["Literature", "Favorites"],
    });
    function LocaleToggle() {
      const { setLanguage } = useI18n();
      return <button type="button" onClick={() => void setLanguage("en")}>switch-to-en</button>;
    }
    render(
      <TestProviders locale="zh-CN">
        <LocaleToggle />
        <BookMetadataEditor
          book={demoBooks[0]}
          onClose={vi.fn()}
          onCompleted={vi.fn()}
          onSavedImmediately={vi.fn()}
          onSaveFailed={vi.fn()}
        />
      </TestProviders>,
    );

    const titleInput = await screen.findByRole("textbox", { name: "书名" });
    expect(screen.getByRole("textbox", { name: "作者" })).toHaveValue("Gu Yuan，Lin Qichi");
    expect(screen.getByRole("textbox", { name: "译者" })).toHaveValue("Translator A，Translator B");
    expect(screen.getByRole("combobox", { name: "标签" })).toBeInTheDocument();
    expect(screen.getByText("Literature")).toBeInTheDocument();
    expect(screen.getByText("Favorites")).toBeInTheDocument();

    fireEvent.change(titleInput, { target: { value: "Edited Title Draft" } });
    fireEvent.change(screen.getByRole("textbox", { name: "译者" }), { target: { value: "Custom Translator，Kept" } });
    fireEvent.click(screen.getByRole("button", { name: "switch-to-en" }));

    expect(await screen.findByRole("textbox", { name: "Authors" })).toHaveValue("Gu Yuan, Lin Qichi");
    expect(screen.getByRole("combobox", { name: "Tags" })).toBeInTheDocument();
    expect(screen.getByText("Literature")).toBeInTheDocument();
    expect(screen.getByText("Favorites")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Edited Title Draft");
    expect(screen.getByRole("textbox", { name: "Translators" })).toHaveValue("Custom Translator，Kept");
  });

  it("clears 5-star 评分 when active star is clicked again, clears 丛书, and ignores blank 书号 rows on save", async () => {
    const original = await api.getBookMetadata(demoBooks[0].id);
    const metadata: BookMetadata = {
      ...original,
      rating: 4,
      series: "旧丛书",
      identifiers: [{ type: "ISBN", value: "9787302123456" }],
    };
    vi.spyOn(api, "getBookMetadata").mockResolvedValue(metadata);
    const save = vi.spyOn(api, "updateBookMetadata").mockResolvedValue({
      metadata: { ...metadata, rating: undefined, series: undefined },
    });

    render(
      <TestProviders>
        <BookMetadataEditor book={demoBooks[0]} onClose={vi.fn()} onCompleted={vi.fn()} onSavedImmediately={vi.fn()} onSaveFailed={vi.fn()} />
      </TestProviders>,
    );

    const bibliography = await screen.findByRole("region", { name: "书目资料" });
    await screen.findByDisplayValue("9787302123456");

    // Click active 4th star to clear rating.
    fireEvent.click(within(bibliography).getAllByRole("radio")[3]!);
    // Add a blank identifier row (should be ignored cleanly on save).
    fireEvent.click(within(bibliography).getByRole("button", { name: "添加书号" }));
    // Clear series via Ant Select clear icon.
    const seriesClear = within(bibliography).getByRole("combobox", { name: "丛书" }).closest(".ant-select")!.querySelector(".ant-select-clear");
    expect(seriesClear).toBeTruthy();
    fireEvent.mouseDown(seriesClear!);
    fireEvent.click(seriesClear!);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(demoBooks[0], expect.objectContaining({
      rating: undefined,
      series: undefined,
      identifiers: [{ type: "ISBN", value: "9787302123456" }],
      manualFields: expect.arrayContaining(["rating", "series"]),
    })));
  });
});
