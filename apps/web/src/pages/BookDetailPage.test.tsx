// Covers direct book details, independent status toggles, Markdown description, auto knowledge entries, return navigation, and role-gated actions.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Routes, useLocation } from "react-router-dom";
import { api, ApiRequestError } from "../api/client";
import { demoBooks } from "../data/demo";
import type { BookMetadata, FileOperationPreview } from "../domain/types";
import { TestProviders } from "../test/TestProviders";
import { LibraryPage } from "./LibraryPage";
import { readingPosts } from "../features/notes/posts-api";
import { BookDetailPage } from "./BookDetailPage";
import * as permissionHooks from "../auth/permissions";

const owner = {
  id: "user-owner",
  username: "owner",
  displayName: "林",
  role: "OWNER",
  mustChangePassword: false,
};

const member = {
  id: "user-member",
  username: "member",
  displayName: "家庭成员",
  role: "MEMBER",
  mustChangePassword: false,
};

function RouteLocation() {
  const location = useLocation();
  return <output data-testid="route-location">{location.pathname}{location.search}{location.state ? ` ${JSON.stringify(location.state)}` : ""}</output>;
}

function metadataForBook(book: (typeof demoBooks)[number]): BookMetadata {
  return {
    id: book.id,
    title: book.title,
    authors: [book.author],
    translators: [],
    description: book.description,
    language: "zh-CN",
    publisher: "Humite典藏",
    publishedDate: "2026",
    isbn: "",
    identifiers: [],
    rating: undefined,
    series: "灯火集",
    tags: book.tags,
    subjectCodes: [],
    sources: {},
    publiclyVisible: true,
    isRead: false,
    archived: false,
  };
}

function renderDetail(initialPath: string, user = owner) {
  sessionStorage.setItem("humite-demo-session", JSON.stringify(user));
  return render(
    <TestProviders initialPath={initialPath}>
      <>
        <Routes>
          <Route path="/library/books/:bookId" element={<BookDetailPage />} />
          <Route path="/library/books/:bookId/edit" element={<div>编辑目标</div>} />
          <Route path="/reader/:bookId" element={<div>阅读目标</div>} />
          <Route path="/library/all" element={<LibraryPage />} />
        </Routes>
        <RouteLocation />
      </>
    </TestProviders>,
  );
}

describe("BookDetailPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(readingPosts, "listBySource").mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(api, "getAiServiceAvailability").mockResolvedValue({
      enabled: false,
      hasConfiguredProvider: false,
      hasEnabledProvider: false,
    });
    vi.spyOn(api, "getBookMetadata").mockImplementation(async (id) => {
      const book = demoBooks.find((candidate) => candidate.id === id);
      if (!book) throw new Error("未找到这本书");
      return metadataForBook(book);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("shows readable language names for mixed legacy language codes", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue({ ...metadataForBook(book), language: "zh-CN,en-US,eng,ru" });
    renderDetail(`/library/books/${book.id}`, member);
    const bibliography = await screen.findByRole("region", { name: "书目资料" });
    expect(within(bibliography).getByText("中文、英文、俄语")).toBeInTheDocument();
    expect(within(bibliography).queryByText(/zh-CN|en-US|eng/)).not.toBeInTheDocument();
  });

  it("loads book metadata directly and starts reading from the detail page", async () => {
    const book = demoBooks[2];
    const getBook = vi.spyOn(api, "getBook").mockResolvedValue(book);
    renderDetail(`/library/books/${book.id}`);

    const titleHeading = await screen.findByRole("heading", { level: 1, name: "书籍详情" });
    expect(titleHeading).toBeInTheDocument();
    const titleClass = Array.from(titleHeading.classList).find((name) => name.startsWith("bk-sx-"));
    expect(titleClass).toBeDefined();
    const titleStyles = Array.from(document.head.querySelectorAll("style[data-humite-sx]"))
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(titleStyles).toContain(`@media (min-width: 0px){.${titleClass}{line-height: 32px;font-size: 26px;}}`);
    expect(titleStyles).toContain(`@media (min-width: 768px){.${titleClass}{line-height: 36px;font-size: 32px;}}`);
    const returnButton = screen.getByRole("button", { name: "返回书库" });
    expect(returnButton).toHaveClass("bk-back-button");
    expect(returnButton.textContent?.trim()).toBe("");
    expect(returnButton.compareDocumentPosition(screen.getByRole("heading", { level: 1, name: "书籍详情" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(returnButton.closest(".bk-action-toolbar")).toBeNull();
    expect(await screen.findByRole("heading", { level: 2, name: book.title })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: `${book.title}封面` })).toHaveAttribute("src", book.coverUrl);
    const bibliography = await screen.findByRole("region", { name: "书目资料" });
    expect(screen.getAllByText(book.author)).toHaveLength(1);
    expect(within(bibliography).queryByText(book.author)).not.toBeInTheDocument();
    expect(screen.getByText(book.description)).toBeInTheDocument();
    expect(screen.getByText(book.format)).toBeInTheDocument();
    expect(within(bibliography).getByText(book.tags.join("、"))).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "馆藏信息" })).not.toBeInTheDocument();
    expect(screen.queryByText(`${book.libraryRoot}/${book.relativePath}`)).not.toBeInTheDocument();
    expect(getBook).toHaveBeenCalledWith(book.id);

    fireEvent.click(screen.getByRole("button", { name: "开始阅读" }));
    expect(screen.getByTestId("route-location")).toHaveTextContent(`/reader/${book.id}`);
  });

  it("offers continue reading when progress exists", async () => {
    const book = { ...demoBooks[1], progress: 42 };
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    renderDetail(`/library/books/${book.id}`, member);

    fireEvent.click(await screen.findByRole("button", { name: "继续阅读" }));

    expect(screen.getByTestId("route-location")).toHaveTextContent(`/reader/${book.id}`);
  });

  it("lets a user with download permission fetch the original through its attachment endpoint", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    renderDetail(`/library/books/${book.id}`, member);

    const download = await screen.findByRole("link", { name: "下载原书" });
    expect(download).toHaveAttribute("href", `/api/v1/books/${book.id}/download`);
    expect(download).toHaveAttribute("download", `${book.title}.${book.format.toLowerCase()}`);
  });

  it("does not offer an original download without download permission", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const usePermissions = permissionHooks.usePermissions;
    vi.spyOn(permissionHooks, "usePermissions").mockImplementation(() => {
      const permissions = usePermissions();
      return { ...permissions, can: (code) => code !== "library.download" && permissions.can(code) };
    });
    renderDetail(`/library/books/${book.id}`, member);

    expect(await screen.findByRole("heading", { level: 2, name: book.title })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "下载原书" })).not.toBeInTheDocument();
  });

  it("keeps download independent from reader streaming permission", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const usePermissions = permissionHooks.usePermissions;
    vi.spyOn(permissionHooks, "usePermissions").mockImplementation(() => {
      const permissions = usePermissions();
      return { ...permissions, can: (code) => code !== "reader.read" && permissions.can(code) };
    });
    renderDetail(`/library/books/${book.id}`, member);

    expect(await screen.findByRole("link", { name: "下载原书" })).toHaveAttribute("href", `/api/v1/books/${book.id}/download`);
    expect(screen.queryByRole("button", { name: "开始阅读" })).not.toBeInTheDocument();
  });

  it("does not offer an original download for an unavailable file", async () => {
    const book = { ...demoBooks[0], status: "MISSING" as const };
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    renderDetail(`/library/books/${book.id}`, member);

    expect(await screen.findByRole("heading", { level: 2, name: book.title })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "下载原书" })).not.toBeInTheDocument();
  });

  it("lets members add a book to a list without exposing management actions", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const getBookMetadata = vi.mocked(api.getBookMetadata);
    renderDetail(`/library/books/${book.id}`, member);

    fireEvent.click(await screen.findByRole("button", { name: "加入书单" }));

    expect(await screen.findByText(`将《${book.title}》加入书单`)).toBeInTheDocument();
    expect(getBookMetadata).toHaveBeenCalledWith(book.id);
    expect(screen.queryByRole("button", { name: "编辑元信息" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理文件" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "删除书籍" })).not.toBeInTheDocument();
  });

  it("routes metadata editing to the dedicated edit page with detail return state", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const updateMetadata = vi.spyOn(api, "updateBookMetadata");
    renderDetail(`/library/books/${book.id}?from=library`);

    const edit = await screen.findByRole("button", { name: "编辑元信息" });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);

    expect(await screen.findByText("编辑目标")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "书名" })).not.toBeInTheDocument();
    expect(updateMetadata).not.toHaveBeenCalled();
    expect(screen.getByTestId("route-location")).toHaveTextContent(`/library/books/${encodeURIComponent(book.id)}/edit`);
    expect(screen.getByTestId("route-location")).toHaveTextContent(`"bookDetailReturnTo":"/library/books/${book.id}"`);
    expect(screen.getByTestId("route-location")).toHaveTextContent('"bookReturnTo":"/library/all"');
  });

  it("preserves both catalog and detail return state when editing from a filtered catalog", async () => {
    const book = demoBooks[1];
    vi.spyOn(api, "listBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    renderDetail("/library/all?q=夜航&format=PDF");

    fireEvent.click(await screen.findByRole("button", { name: `${book.title}封面` }));
    fireEvent.click(await screen.findByRole("button", { name: "编辑元信息" }));

    expect(await screen.findByText("编辑目标")).toBeInTheDocument();
    expect(screen.getByTestId("route-location")).toHaveTextContent(`/library/books/${encodeURIComponent(book.id)}/edit`);
    expect(screen.getByTestId("route-location")).toHaveTextContent(`"bookDetailReturnTo":"/library/books/${book.id}"`);
    expect(screen.getByTestId("route-location")).toHaveTextContent('"bookReturnTo":"/library/all?q=夜航&format=PDF"');
  });

  it("omits 作者简介/作者介绍 and 目录 even if present on DTO and does not render or fetch bibliography source", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue({
      ...metadataForBook(book),
      authorBiography: "已有作者介绍",
      tableOfContents: "旧目录",
      sources: { authorBiography: "FILE", tableOfContents: "FILE" },
    });
    const source = vi.spyOn(api, "getBookBibliographySource");
    renderDetail(`/library/books/${book.id}`);

    await screen.findByRole("region", { name: "书目资料" });
    for (const forbidden of ["已有作者介绍", "旧目录", "作者简介", "作者介绍", "目录"]) {
      expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: forbidden })).not.toBeInTheDocument();
    }
    expect(source).not.toHaveBeenCalled();
  });

  it("removes 重命名原文件 and 重命名源文件 buttons even when user has library.files without library.edit", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const usePermissions = permissionHooks.usePermissions;
    vi.spyOn(permissionHooks, "usePermissions").mockImplementation(() => {
      const permissions = usePermissions();
      return { ...permissions, can: (code) => code !== "library.edit" && permissions.can(code) };
    });
    renderDetail(`/library/books/${book.id}`);

    expect(await screen.findByRole("heading", { level: 2, name: book.title })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "编辑元信息" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理文件" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重命名原文件" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重命名源文件" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /同时写回/ })).not.toBeInTheDocument();
  });

  it("renders 已读, 归档, 公开展示 directly above 书目资料 as independent checkboxes and persists any combination", async () => {
    const serverState = { isRead: false, archived: false, publiclyVisible: false };
    const book = { ...demoBooks[0] };
    vi.spyOn(api, "getBook").mockImplementation(async () => ({ ...book, isRead: serverState.isRead, archived: serverState.archived }));
    vi.mocked(api.getBookMetadata).mockImplementation(async () => ({
      ...metadataForBook(book),
      isRead: serverState.isRead,
      archived: serverState.archived,
      publiclyVisible: serverState.publiclyVisible,
    }));
    const updateStatus = vi.spyOn(api, "updateBookStatus").mockImplementation(async (_id, patch) => {
      if (patch.isRead !== undefined) serverState.isRead = patch.isRead;
      if (patch.archived !== undefined) serverState.archived = patch.archived;
      if (patch.publiclyVisible !== undefined) serverState.publiclyVisible = patch.publiclyVisible;
      return { bookId: book.id, ...serverState };
    });

    renderDetail(`/library/books/${book.id}`, owner);

    const statusGroup = await screen.findByRole("group", { name: "书籍状态" });
    const bibliographyHeading = screen.getByRole("heading", { level: 3, name: "书目资料" });
    const editButton = screen.getByRole("button", { name: "编辑元信息" });
    expect(editButton.compareDocumentPosition(statusGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(statusGroup.compareDocumentPosition(bibliographyHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const readBox = within(statusGroup).getByRole("checkbox", { name: "已读" });
    const archivedBox = within(statusGroup).getByRole("checkbox", { name: "归档" });
    const publicBox = within(statusGroup).getByRole("checkbox", { name: "公开展示" });
    expect(readBox).not.toBeChecked();
    expect(archivedBox).not.toBeChecked();
    expect(publicBox).not.toBeChecked();
    expect(publicBox).toBeEnabled();

    fireEvent.click(readBox);
    await waitFor(() => expect(updateStatus).toHaveBeenNthCalledWith(1, book.id, { isRead: true }));
    await waitFor(() => expect(readBox).toBeChecked());
    expect(archivedBox).not.toBeChecked();
    expect(publicBox).not.toBeChecked();

    fireEvent.click(archivedBox);
    await waitFor(() => expect(updateStatus).toHaveBeenNthCalledWith(2, book.id, { archived: true }));
    await waitFor(() => expect(archivedBox).toBeChecked());
    expect(readBox).toBeChecked();
    expect(publicBox).not.toBeChecked();

    fireEvent.click(publicBox);
    await waitFor(() => expect(updateStatus).toHaveBeenNthCalledWith(3, book.id, { publiclyVisible: true }));
    await waitFor(() => expect(publicBox).toBeChecked());
    expect(readBox).toBeChecked();
    expect(archivedBox).toBeChecked();

    // 公开展示 must not be inside the read-only 书目资料 grid.
    const bibliography = screen.getByRole("region", { name: "书目资料" });
    expect(within(bibliography).queryByText("公开展示")).not.toBeInTheDocument();
  });

  it("performs field-scoped optimistic rollback on status update failure and gates 公开展示 for MEMBER", async () => {
    const serverState = { isRead: false, archived: false, publiclyVisible: true };
    const book = { ...demoBooks[0] };
    vi.spyOn(api, "getBook").mockImplementation(async () => ({ ...book, isRead: serverState.isRead, archived: serverState.archived }));
    vi.mocked(api.getBookMetadata).mockImplementation(async () => ({
      ...metadataForBook(book),
      isRead: serverState.isRead,
      archived: serverState.archived,
      publiclyVisible: serverState.publiclyVisible,
    }));
    const updateStatus = vi.spyOn(api, "updateBookStatus")
      .mockImplementationOnce(async (_id, patch) => {
        serverState.isRead = Boolean(patch.isRead);
        return { bookId: book.id, ...serverState };
      })
      .mockRejectedValueOnce(new Error("状态保存失败"));

    renderDetail(`/library/books/${book.id}`, member);

    const statusGroup = await screen.findByRole("group", { name: "书籍状态" });
    const readBox = within(statusGroup).getByRole("checkbox", { name: "已读" });
    const archivedBox = within(statusGroup).getByRole("checkbox", { name: "归档" });
    const publicBox = within(statusGroup).getByRole("checkbox", { name: "公开展示" });

    await waitFor(() => expect(publicBox).toBeChecked());
    expect(publicBox).toBeDisabled();
    expect(readBox).toBeEnabled();
    expect(archivedBox).toBeEnabled();

    fireEvent.click(readBox);
    await waitFor(() => expect(updateStatus).toHaveBeenNthCalledWith(1, book.id, { isRead: true }));
    await waitFor(() => expect(readBox).toBeChecked());

    fireEvent.click(archivedBox);
    await waitFor(() => expect(updateStatus).toHaveBeenNthCalledWith(2, book.id, { archived: true }));
    expect(await screen.findByRole("alert")).toHaveTextContent("状态保存失败");
    // Only archived rolls back; isRead remains checked.
    await waitFor(() => expect(archivedBox).not.toBeChecked());
    expect(readBox).toBeChecked();
  });

  it("automatically reads and AI-processes 知识条目 when unprocessed and AI is enabled", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata)
      .mockResolvedValueOnce({ ...metadataForBook(book), knowledgeTerms: [] })
      .mockResolvedValue({ ...metadataForBook(book), knowledgeTerms: ["数字人文", "版本学"] });
    vi.spyOn(api, "getBookKnowledge").mockResolvedValue({
      points: [],
      fingerprint: book.fingerprint,
      sampledSections: 0,
      totalSections: 5,
    });
    vi.mocked(api.getAiServiceAvailability).mockResolvedValue({
      enabled: true,
      hasConfiguredProvider: true,
      hasEnabledProvider: true,
    });
    let resolveGenerate!: (value: Awaited<ReturnType<typeof api.generateBookKnowledge>>) => void;
    const generate = vi.spyOn(api, "generateBookKnowledge").mockImplementationOnce(
      () => new Promise((resolve) => { resolveGenerate = resolve; }),
    );

    renderDetail(`/library/books/${book.id}`, owner);

    expect(await screen.findByText("正在自动识别知识条目…")).toBeInTheDocument();
    expect(generate).toHaveBeenCalledExactlyOnceWith(book.id);

    await act(async () => {
      resolveGenerate([]);
      await Promise.resolve();
    });

    expect(await screen.findByText("数字人文")).toBeInTheDocument();
    expect(screen.getByText("版本学")).toBeInTheDocument();
  });

  it("leaves 知识条目 empty without error alert on 409 KNOWLEDGE_BUSY or disabled AI", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue({ ...metadataForBook(book), knowledgeTerms: [] });
    vi.spyOn(api, "getBookKnowledge").mockResolvedValue({
      points: [],
      fingerprint: book.fingerprint,
      sampledSections: 0,
      totalSections: 5,
    });
    vi.mocked(api.getAiServiceAvailability).mockResolvedValue({
      enabled: true,
      hasConfiguredProvider: true,
      hasEnabledProvider: true,
    });
    const generate = vi.spyOn(api, "generateBookKnowledge").mockRejectedValueOnce(
      new ApiRequestError("知识条目生成中", 409, "KNOWLEDGE_BUSY"),
    );

    renderDetail(`/library/books/${book.id}`, owner);

    await waitFor(() => expect(generate).toHaveBeenCalledExactlyOnceWith(book.id));
    const knowledgeSection = await screen.findByRole("region", { name: "知识条目" });
    await waitFor(() => expect(within(knowledgeSection).getByText("—")).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["OWNER", "ADMIN"])("requires a second confirmation and allows cancelling deletion as %s", async (role) => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const preview = {
      previewToken: "detail-trash-preview",
      type: "TRASH",
      sourcePath: book.relativePath,
      requiredBytes: 0,
      expectedFingerprint: book.fingerprint,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      warnings: [],
      conflicts: [],
    } satisfies FileOperationPreview;
    const prepare = vi.spyOn(api, "previewFileOperation").mockResolvedValue(preview);
    const execute = vi.spyOn(api, "executeFileOperation");
    renderDetail(`/library/books/${book.id}`, { ...owner, role });

    fireEvent.click(await screen.findByRole("button", { name: "删除书籍" }));
    expect(await screen.findByText("请确认是否将这本书移入回收站。")).toBeInTheDocument();
    await waitFor(() => expect(prepare).toHaveBeenCalledWith(book, "TRASH"));
    await waitFor(() => expect(screen.getByRole("button", { name: "确认移入回收站" })).toBeEnabled());
    expect(execute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(execute).not.toHaveBeenCalled();
    expect(screen.getByTestId("route-location")).toHaveTextContent(`/library/books/${book.id}`);
  });

  it.each(["SUCCEEDED", "PLANNED"] as const)("returns to the catalog after a confirmed %s trash task", async (status) => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const preview = {
      previewToken: "detail-trash-confirm",
      type: "TRASH",
      sourcePath: book.relativePath,
      requiredBytes: 0,
      expectedFingerprint: book.fingerprint,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      warnings: [],
      conflicts: [],
    } satisfies FileOperationPreview;
    vi.spyOn(api, "previewFileOperation").mockResolvedValue(preview);
    const execute = vi.spyOn(api, "executeFileOperation").mockResolvedValue({
      id: "trash-job",
      type: "TRASH",
      status,
      sourcePath: book.relativePath,
      createdAt: new Date().toISOString(),
    });
    renderDetail(`/library/books/${book.id}`);

    fireEvent.click(await screen.findByRole("button", { name: "删除书籍" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "确认移入回收站" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "确认移入回收站" }));
    await waitFor(() => expect(execute).toHaveBeenCalledExactlyOnceWith(preview));
    await waitFor(() => expect(screen.getByTestId("route-location")).toHaveTextContent("/library/all"));
  });

  it("keeps the detail and offers retry when confirmed deletion fails", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.spyOn(api, "previewFileOperation").mockResolvedValue({
      previewToken: "detail-trash-fail",
      type: "TRASH",
      sourcePath: book.relativePath,
      requiredBytes: 0,
      expectedFingerprint: book.fingerprint,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      warnings: [],
      conflicts: [],
    });
    vi.spyOn(api, "executeFileOperation").mockRejectedValue(new Error("文件已变化，请重新检查。"));
    renderDetail(`/library/books/${book.id}`);

    fireEvent.click(await screen.findByRole("button", { name: "删除书籍" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "确认移入回收站" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "确认移入回收站" }));
    expect(await screen.findByText("文件已变化，请重新检查。")).toBeInTheDocument();
    expect(screen.getByTestId("route-location")).toHaveTextContent(`/library/books/${book.id}`);
    expect(screen.getByRole("button", { name: "取消" })).toBeEnabled();
  });

  it("retries a failed direct detail load", async () => {
    const book = demoBooks[0];
    const getBook = vi.spyOn(api, "getBook")
      .mockRejectedValueOnce(new ApiRequestError("暂时不可用", 503, "BOOK_UNAVAILABLE", "book-request-123456"))
      .mockResolvedValueOnce(book);
    renderDetail(`/library/books/${book.id}`);

    expect(await screen.findByRole("alert", { name: "错误页面" })).toHaveTextContent("503");
    expect(screen.getByRole("alert")).toHaveTextContent("BOOK_UNAVAILABLE");
    expect(screen.getByRole("alert")).toHaveTextContent("book-request-123456");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByRole("heading", { level: 2, name: book.title })).toBeInTheDocument();
    await waitFor(() => expect(getBook).toHaveBeenCalledTimes(2));
  });

  it("shows all book metadata fields, multi-entry 书号, 5-star 评分, and plain-text 简介 without Markdown parsing when available", async () => {
    const book = demoBooks[0];
    const metadata: BookMetadata = {
      id: book.id,
      title: "完整书目标题",
      subtitle: "副标题示例",
      authors: ["作者甲", "作者乙"],
      translators: ["译者丙"],
      language: "中文",
      publisher: "示例出版社",
      publishedDate: "2025-03-12",
      isbn: "978-7-0000-0000-0",
      identifiers: [
        { type: "ISBN", value: "978-7-0000-0000-0" },
        { type: "DOI", value: "10.1000/demo" },
      ],
      rating: 4,
      description: "## 章节概要\n\n来自元数据的**纯文本简介**。",
      series: "测试丛书",
      seriesIndex: 3,
      tags: ["文学", "藏书"],
      subjectCodes: ["FB"],
      publiclyVisible: false,
      sources: {},
    };
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue(metadata);
    renderDetail(`/library/books/${book.id}`, member);

    const bibliography = await screen.findByRole("region", { name: "书目资料" });
    const fieldsList = bibliography.querySelector("dl");
    expect(fieldsList).not.toBeNull();
    expect(getComputedStyle(fieldsList!).display).toBe("grid");
    expect(getComputedStyle(fieldsList!).gridTemplateColumns).toBe("minmax(0, 1fr)");
    const fieldsGridClass = Array.from(fieldsList!.classList).find((name) => name.startsWith("bk-sx-"));
    expect(fieldsGridClass).toBeDefined();
    const detailStyles = Array.from(document.head.querySelectorAll("style[data-humite-sx]"))
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(detailStyles).not.toContain(`@media (min-width: 768px){.${fieldsGridClass}{grid-template-columns:`);
    expect(detailStyles).not.toContain("repeat(auto-fill, minmax(min(100%, 240px), 1fr))");
    expect(fieldsList!.querySelectorAll("dt")).toHaveLength(10);
    expect(Array.from(fieldsList!.querySelectorAll("dt")).map((dt) => dt.textContent)).toEqual([
      "译者",
      "出版社",
      "出版日期",
      "书号",
      "语言",
      "丛书",
      "丛书/系列编号",
      "评分",
      "标签",
      "学科分类",
    ]);
    const firstField = fieldsList!.querySelector("dt")?.parentElement as HTMLElement | null;
    expect(firstField).not.toBeNull();
    expect(getComputedStyle(firstField!).flexDirection).toBe("column");
    for (const heading of ["书目资料", "知识条目", "简介"]) {
      expect(screen.getByRole("heading", { level: 3, name: heading })).toBeInTheDocument();
    }
    for (const forbidden of ["作者简介", "作者介绍", "目录"]) {
      expect(screen.queryByRole("heading", { level: 3, name: forbidden })).not.toBeInTheDocument();
    }
    for (const value of [
      "译者丙",
      "中文",
      "示例出版社",
      "2025年03月",
      "ISBN: 978-7-0000-0000-0",
      "DOI: 10.1000/demo",
      "测试丛书",
      "3",
      "文学、藏书",
      "小说（F） / 文学与一般小说（FB）",
    ]) {
      expect(within(bibliography).getByText(value)).toBeInTheDocument();
    }
    const ratingStars = within(bibliography).getAllByRole("radio");
    expect(ratingStars).toHaveLength(5);
    expect(ratingStars[3]).toHaveAttribute("aria-checked", "true");
    expect(within(bibliography).queryByText("仅书库内可见")).not.toBeInTheDocument();

    expect(screen.getByRole("heading", { level: 2, name: "完整书目标题" })).toBeInTheDocument();
    for (const value of ["完整书目标题", "副标题示例", "作者甲 / 作者乙"]) {
      expect(screen.getAllByText(value)).toHaveLength(1);
      expect(within(bibliography).queryByText(value)).not.toBeInTheDocument();
    }
    const descriptionRegion = screen.getByRole("region", { name: "简介" });
    expect(within(descriptionRegion).getByText(/## 章节概要/)).toBeInTheDocument();
    expect(within(descriptionRegion).getByText(/来自元数据的\*\*纯文本简介\*\*/)).toBeInTheDocument();
    expect(descriptionRegion.querySelector("h2, strong")).toBeNull();
    const reviewsRegion = await screen.findByRole("region", { name: "随笔" });
    expect(reviewsRegion.parentElement).toBe(bibliography.parentElement);
    expect(reviewsRegion.parentElement).toBe(descriptionRegion.parentElement);
    expect(bibliography.compareDocumentPosition(reviewsRegion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(descriptionRegion.compareDocumentPosition(reviewsRegion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows a placeholder for each missing book metadata field", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue({
      id: book.id,
      title: book.title,
      authors: [],
      translators: [],
      tags: [],
      sources: {},
    });
    renderDetail(`/library/books/${book.id}`, member);

    const bibliography = await screen.findByRole("region", { name: "书目资料" });
    expect(within(bibliography).getAllByText("—")).toHaveLength(10);
    const description = await screen.findByRole("region", { name: "简介" });
    expect(within(description).getByText("—")).toBeInTheDocument();
  });

  it("does not call getBookBibliographySource for signed-in readers", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    const sourceSpy = vi.spyOn(api, "getBookBibliographySource");
    renderDetail(`/library/books/${book.id}`, member);

    expect(await screen.findByRole("heading", { name: book.title, level: 2 })).toBeInTheDocument();
    await waitFor(() => expect(api.getBookMetadata).toHaveBeenCalledWith(book.id));
    expect(sourceSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("retries failed metadata independently from the book request", async () => {
    const book = demoBooks[0];
    const getBook = vi.spyOn(api, "getBook").mockResolvedValue(book);
    let rejectMetadata: ((reason: Error) => void) | undefined;
    const getBookMetadata = vi.mocked(api.getBookMetadata).mockImplementationOnce(() => new Promise((_resolve, reject) => {
      rejectMetadata = reject;
    }));
    renderDetail(`/library/books/${book.id}`, member);

    await screen.findByRole("region", { name: "书目资料" });
    await waitFor(() => expect(rejectMetadata).toBeTypeOf("function"));
    await act(async () => rejectMetadata?.(new Error("元数据暂时不可用")));
    expect(await screen.findByText("书目资料暂时无法加载。")).toBeInTheDocument();
    const retryMetadata = screen.getByRole("button", { name: "重试元数据" });
    getBookMetadata.mockResolvedValue(metadataForBook(book));
    fireEvent.click(retryMetadata);

    const loadedBibliography = await screen.findByRole("region", { name: "书目资料" });
    expect(await within(loadedBibliography).findByText("Humite典藏")).toBeInTheDocument();
    await waitFor(() => expect(getBookMetadata).toHaveBeenCalledTimes(2));
    expect(getBook).toHaveBeenCalledTimes(1);
  });

  it("opens a separate detail route from a filtered catalog and returns with filters intact", async () => {
    const book = demoBooks[1];
    vi.spyOn(api, "listBooks").mockResolvedValue({ items: [book] });
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    sessionStorage.setItem("humite-demo-session", JSON.stringify(owner));
    render(
      <TestProviders initialPath="/library/all?q=夜航&format=PDF&sort=title">
        <>
          <Routes>
            <Route path="/library/all" element={<LibraryPage />} />
            <Route path="/library/books/:bookId" element={<BookDetailPage />} />
          </Routes>
          <RouteLocation />
        </>
      </TestProviders>,
    );

    fireEvent.click(await screen.findByRole("button", { name: `${book.title}封面` }));

    expect(await screen.findByRole("heading", { level: 2, name: book.title })).toBeInTheDocument();
    expect(screen.getByTestId("route-location")).toHaveTextContent(`/library/books/${book.id}`);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返回书库" }));

    await waitFor(() => expect(screen.getByTestId("route-location")).toHaveTextContent("/library/all?q=夜航&format=PDF&sort=title"));
    expect(await screen.findByRole("heading", { name: "全部藏书" })).toBeInTheDocument();
  });

  it("renders English metadata formatting, status toggles, Thema paths, and tag separators when locale is en", async () => {
    const book = demoBooks[0];
    sessionStorage.setItem("humite-demo-session", JSON.stringify(member));
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue({
      ...metadataForBook(book),
      language: "zh,en,ru",
      publishedDate: "2025-03",
      tags: ["Fiction", "Classic"],
      subjectCodes: ["FB"],
      identifiers: [{ type: "ISBN", value: "978-1-2345-6789-0" }],
      rating: 5,
      publiclyVisible: false,
      isRead: true,
      archived: false,
    });
    render(
      <TestProviders locale="en" initialPath={`/library/books/${book.id}`}>
        <Routes><Route path="/library/books/:bookId" element={<BookDetailPage />} /></Routes>
      </TestProviders>,
    );
    expect(await screen.findByRole("heading", { name: "Book Details", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to Library" })).toBeInTheDocument();
    const statusGroup = await screen.findByRole("group", { name: "Book status" });
    expect(within(statusGroup).getByRole("checkbox", { name: "Read" })).toBeChecked();
    expect(within(statusGroup).getByRole("checkbox", { name: "Archived" })).not.toBeChecked();
    expect(within(statusGroup).getByRole("checkbox", { name: "Public Visibility" })).toBeDisabled();

    const bibliography = await screen.findByRole("region", { name: "Bibliographic Details" });
    expect(await within(bibliography).findByText("2025-03")).toBeInTheDocument();
    expect(within(bibliography).getByText("Chinese, English, Russian")).toBeInTheDocument();
    expect(within(bibliography).getByText("Fiction, Classic")).toBeInTheDocument();
    expect(within(bibliography).getByText("ISBN: 978-1-2345-6789-0")).toBeInTheDocument();
    expect(within(bibliography).getByRole("link", { name: /Fiction \(F\) \/ Fiction: literary and general non-genre \(FB\)/ })).toBeInTheDocument();
  });

  it("handles rapid concurrent toggles across status checkboxes without clobbering each other", async () => {
    const serverState = { isRead: false, archived: false, publiclyVisible: false };
    const book = { ...demoBooks[0] };
    vi.spyOn(api, "getBook").mockImplementation(async () => ({ ...book, isRead: serverState.isRead, archived: serverState.archived }));
    vi.mocked(api.getBookMetadata).mockImplementation(async () => ({
      ...metadataForBook(book),
      ...serverState,
    }));
    let resolveRead!: (value: Awaited<ReturnType<typeof api.updateBookStatus>>) => void;
    let resolveArchived!: (value: Awaited<ReturnType<typeof api.updateBookStatus>>) => void;
    const updateStatus = vi.spyOn(api, "updateBookStatus")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveArchived = resolve; }));

    renderDetail(`/library/books/${book.id}`, owner);
    const statusGroup = await screen.findByRole("group", { name: "书籍状态" });
    const readBox = within(statusGroup).getByRole("checkbox", { name: "已读" });
    const archivedBox = within(statusGroup).getByRole("checkbox", { name: "归档" });
    await waitFor(() => expect(within(statusGroup).getByRole("checkbox", { name: "公开展示" })).toBeEnabled());

    fireEvent.click(readBox);
    fireEvent.click(archivedBox);
    expect(updateStatus).toHaveBeenNthCalledWith(1, book.id, { isRead: true });
    expect(updateStatus).toHaveBeenNthCalledWith(2, book.id, { archived: true });
    await waitFor(() => expect(readBox).toBeChecked());
    await waitFor(() => expect(archivedBox).toBeChecked());

    await act(async () => {
      serverState.isRead = true;
      resolveRead({ bookId: book.id, ...serverState });
      await Promise.resolve();
    });

    await act(async () => {
      serverState.archived = true;
      resolveArchived({ bookId: book.id, ...serverState });
      await Promise.resolve();
    });
    await waitFor(() => expect(readBox).toBeChecked());
    await waitFor(() => expect(archivedBox).toBeChecked());
  });

  it("renders literal HTML and markup safely as plain text in 简介 and leaves 知识条目 empty without retriggering on same fingerprint", async () => {
    const book = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(book);
    vi.mocked(api.getBookMetadata).mockResolvedValue({
      ...metadataForBook(book),
      description: "<script>window.__xss=1</script>\n\n<img src=x onerror=\"alert(1)\" alt=\"安全占位\" />\n\n[恶意](javascript:alert(1)) **安全正文**",
      knowledgeTerms: [],
    });
    const getKnowledge = vi.spyOn(api, "getBookKnowledge").mockResolvedValue({
      points: [],
      fingerprint: book.fingerprint,
      sampledSections: 0,
      totalSections: 3,
    });
    vi.mocked(api.getAiServiceAvailability).mockResolvedValue({
      enabled: true,
      hasConfiguredProvider: true,
      hasEnabledProvider: true,
    });
    const generate = vi.spyOn(api, "generateBookKnowledge").mockResolvedValue([]);

    renderDetail(`/library/books/${book.id}`, owner);

    const descriptionRegion = await screen.findByRole("region", { name: "简介" });
    expect(within(descriptionRegion).getByText(/安全正文/)).toBeInTheDocument();
    expect(descriptionRegion.querySelector("script")).toBeNull();
    expect(descriptionRegion.querySelector("img")).toBeNull();
    expect(descriptionRegion.querySelector("a[href^='javascript:']")).toBeNull();
    expect(descriptionRegion.querySelector("strong")).toBeNull();

    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getKnowledge).toHaveBeenCalledTimes(2));
    const knowledgeSection = screen.getByRole("region", { name: "知识条目" });
    await waitFor(() => expect(within(knowledgeSection).getByText("—")).toBeInTheDocument());
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("does not fetch or auto-generate 知识条目 when book is unavailable or lacks reader.read", async () => {
    const unavailableBook = { ...demoBooks[0], status: "MISSING" as const };
    vi.spyOn(api, "getBook").mockResolvedValue(unavailableBook);
    vi.mocked(api.getBookMetadata).mockResolvedValue({ ...metadataForBook(unavailableBook), knowledgeTerms: [] });
    const getKnowledge = vi.spyOn(api, "getBookKnowledge");
    const generate = vi.spyOn(api, "generateBookKnowledge");

    const first = renderDetail(`/library/books/${unavailableBook.id}`, owner);
    const section1 = await screen.findByRole("region", { name: "知识条目" });
    expect(within(section1).getByText("—")).toBeInTheDocument();
    expect(getKnowledge).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    first.unmount();

    const availableBook = demoBooks[0];
    vi.spyOn(api, "getBook").mockResolvedValue(availableBook);
    vi.mocked(api.getBookMetadata).mockResolvedValue({ ...metadataForBook(availableBook), knowledgeTerms: [] });
    const usePermissions = permissionHooks.usePermissions;
    vi.spyOn(permissionHooks, "usePermissions").mockImplementation(() => {
      const permissions = usePermissions();
      return { ...permissions, can: (code) => code !== "reader.read" && permissions.can(code) };
    });

    renderDetail(`/library/books/${availableBook.id}`, owner);
    const section2 = await screen.findByRole("region", { name: "知识条目" });
    expect(within(section2).getByText("—")).toBeInTheDocument();
    expect(getKnowledge).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });
});
