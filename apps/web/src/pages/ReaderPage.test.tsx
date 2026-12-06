// 覆盖选中文字后的私人批注、即时样式与工具栏定位，区分 UI 反馈和持久化动作。
// Covers private annotations, immediate styling and toolbar placement after selection, separating UI feedback from persistence.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { Route, Routes } from "react-router-dom";
import { TestProviders } from "../test/TestProviders";
import { ReaderPage } from "./ReaderPage";
import { readerSelectionFromRect } from "../components/readers/types";
import { api, ApiRequestError } from "../api/client";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { getActiveLocale } from "../i18n/active-locale";

const markdownEditorBindings = vi.hoisted(() => ({ props: undefined as { mode: string; maxLength?: number; disabled?: boolean; autoFocus?: boolean } | undefined }));

vi.mock("../features/content/MarkdownEditor", () => ({
  MarkdownEditor: ({ value, onChange, label, disabled, mode, maxLength, autoFocus }: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean; mode: string; maxLength?: number; autoFocus?: boolean }) => {
    markdownEditorBindings.props = { mode, maxLength, disabled, autoFocus };
    return <textarea aria-label={label} value={value} disabled={disabled} data-mode={mode} data-max-length={maxLength} onChange={event => onChange(event.target.value)} />;
  },
}));

function openNotesDrawer() {
  fireEvent.click(screen.getByRole("button", { name: "更多阅读操作" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "本书笔记" }));
}

describe("ReaderPage", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.setItem("humite-demo-session", JSON.stringify({
      id: "user-owner", username: "owner", displayName: "林", role: "OWNER", mustChangePassword: false,
    }));
  });

  afterEach(() => vi.restoreAllMocks());

  it("ignores a corrupt local note draft without breaking the reader", async () => {
    localStorage.setItem("humite-note-draft:user-owner:book-1", JSON.stringify({
      note: { text: "invalid note payload" },
      selection: { quote: "河面先暗了一层", locator: "epubcfi(/6/14!/4/2)", x: 120, y: 200, placement: "ABOVE" },
    }));

    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);

    expect(await screen.findByRole("heading", { name: "灯下" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "高亮并写笔记" })).not.toBeInTheDocument();
  });

  it("anchors the annotation toolbar beside the selected text", () => {
    const selection = readerSelectionFromRect({
      quote: "选中的一句话",
      locator: "epubcfi(/6/14!/4/2)",
      rect: { left: 240, right: 640, top: 520, bottom: 582, width: 400, height: 62 },
      frameRect: { left: 120, top: 74 },
    });

    expect(selection).toMatchObject({ x: 560, y: 586, placement: "ABOVE" });
  });

  it("places the annotation toolbar below a selection near the top edge", () => {
    const selection = readerSelectionFromRect({
      quote: "页首文字",
      locator: "pdf:page=1",
      rect: { left: 100, right: 260, top: 26, bottom: 58, width: 160, height: 32 },
    });

    expect(selection).toMatchObject({ y: 66, placement: "BELOW" });
  });

  it("applies the chosen highlight color directly from the selection toolbar", async () => {
    const removeAllRanges = vi.fn();
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "黄昏从山脊落下来时",
      rangeCount: 1,
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 120, width: 160, top: 220 }) }),
      removeAllRanges,
    } as unknown as Selection);

    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });
    fireEvent.mouseUp(screen.getByRole("article"));

    expect(screen.queryByRole("button", { name: "高亮" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "使用粉色荧光笔高亮" }));

    await waitFor(() => expect(screen.getByText("黄昏从山脊落下来时", { selector: "mark" })).toHaveAttribute("data-highlight-color", "PINK"));
    expect(screen.queryByText("高亮已私人同步")).not.toBeInTheDocument();
    expect(screen.getByText("黄昏从山脊落下来时", { selector: "mark" })).toHaveAttribute("data-highlight-color", "PINK");
    expect(screen.queryByRole("toolbar", { name: "批注工具" })).not.toBeInTheDocument();
    expect(removeAllRanges).toHaveBeenCalled();
  });

  it("turns a text selection into a private highlight and note", async () => {
    const removeAllRanges = vi.fn();
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "河面先暗了一层",
      rangeCount: 1,
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 120, width: 160, top: 220 }) }),
      removeAllRanges,
    } as unknown as Selection);

    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });
    fireEvent.mouseUp(screen.getByRole("article"));
    expect(screen.getByRole("toolbar", { name: "批注工具" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "高亮" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下划线" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "加粗" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "高亮＋笔记" }));
    expect(screen.getByRole("button", { name: "选择黄色荧光笔" })).toHaveAttribute("aria-pressed", "true");
    const editor = screen.getByRole("textbox", { name: "写下这段文字带来的想法" });
    expect(editor).toHaveAttribute("data-mode", "note");
    expect(editor).toHaveAttribute("data-max-length", "20000");
    expect(markdownEditorBindings.props?.autoFocus).toBe(true);
    const aiButton = screen.getByRole("button", { name: "AI 整理笔记" });
    expect(aiButton).toHaveClass("bk-ai-icon-button");
    expect(aiButton.textContent).toBe("");
    expect(editor.closest(".bk-input-action-group")).toContainElement(aiButton);
    fireEvent.click(screen.getByRole("button", { name: "选择粉色荧光笔" }));
    expect(screen.getByRole("button", { name: "选择粉色荧光笔" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(editor, { target: { value: "记住这层暮色。" } });
    fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));

    await waitFor(() => expect(screen.getByText("河面先暗了一层", { selector: "mark" })).toHaveAttribute("data-highlight-color", "PINK"));
    expect(screen.queryByText("高亮和笔记已私人同步")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "高亮并写笔记" })).not.toBeInTheDocument());
    expect(screen.getByText("河面先暗了一层", { selector: "mark" })).toHaveAttribute("data-highlight-color", "PINK");
    openNotesDrawer();
    expect(await screen.findByText("高亮笔记")).toBeInTheDocument();
    expect(await screen.findByText("“河面先暗了一层”")).toBeInTheDocument();
    expect(screen.getByText("记住这层暮色。")).toBeInTheDocument();
    expect(removeAllRanges).toHaveBeenCalled();
  });

  it("saves an online note and closes selection tools when local draft storage is blocked", async () => {
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "存储受限时仍可阅读",
      rangeCount: 1,
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 120, width: 160, top: 220 }) }),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);
    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });

    fireEvent.mouseUp(screen.getByRole("article"));
    fireEvent.click(screen.getByRole("button", { name: "高亮＋笔记" }));
    fireEvent.change(screen.getByRole("textbox", { name: "写下这段文字带来的想法" }), { target: { value: "在线保存成功" } });
    fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "高亮并写笔记" })).not.toBeInTheDocument());
    openNotesDrawer();
    expect(await screen.findByText("在线保存成功")).toBeInTheDocument();
  });

  it("saves an underline directly from the selection toolbar", async () => {
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "木桨在水里划出细长的纹路",
      rangeCount: 1,
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 180, width: 210, top: 260 }) }),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });
    fireEvent.mouseUp(screen.getByRole("article"));
    fireEvent.click(screen.getByRole("button", { name: "下划线" }));

    await waitFor(() => expect(screen.getByText("木桨在水里划出细长的纹路", { selector: "mark" })).toHaveStyle({ textDecoration: "underline" }));
    expect(screen.queryByText("下划线已私人同步")).not.toBeInTheDocument();
    expect(screen.getByText("木桨在水里划出细长的纹路", { selector: "mark" })).toHaveStyle({ textDecoration: "underline" });
    openNotesDrawer();
    expect(await screen.findByText("下划线")).toBeInTheDocument();
  });

  it("applies bold to the selected reader text immediately", async () => {
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "像有人把一天的光慢慢折进书页",
      rangeCount: 1,
      getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 180, width: 240, top: 260 }) }),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });
    fireEvent.mouseUp(screen.getByRole("article"));
    fireEvent.click(screen.getByRole("button", { name: "加粗" }));

    await waitFor(() => expect(screen.getByText("像有人把一天的光慢慢折进书页", { selector: "mark" })).toHaveStyle({ fontWeight: "700" }));
    expect(screen.queryByText("加粗已私人同步")).not.toBeInTheDocument();
    expect(screen.getByText("像有人把一天的光慢慢折进书页", { selector: "mark" })).toHaveStyle({ fontWeight: "700" });
  });

  it("shares the reader theme choice with the whole site", async () => {
    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });

    fireEvent.click(screen.getByRole("button", { name: "阅读设置" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "夜间" }));

    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-humite-theme", "night"));
    expect(localStorage.getItem("humite-theme-preference")).toBe("NIGHT");

    fireEvent.click(screen.getByRole("menuitem", { name: "跟随系统" }));
    expect(document.documentElement).toHaveAttribute("data-humite-theme", "paper");
    expect(localStorage.getItem("humite-theme-preference")).toBeNull();
  });

  it("keeps the reader usable when local preference writes are blocked", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Storage blocked", "SecurityError"); });

    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    expect(await screen.findByRole("heading", { name: "灯下" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "阅读设置" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "夜间" }));

    expect(document.documentElement).toHaveAttribute("data-humite-theme", "night");
    expect(screen.getByRole("heading", { name: "灯下" })).toBeInTheDocument();
  });

  it("persists the page-turn effect switch in reader settings", async () => {
    render(<TestProviders initialPath="/reader/book-1"><Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes></TestProviders>);
    await screen.findByRole("heading", { name: "灯下" });

    fireEvent.click(screen.getByRole("button", { name: "阅读设置" }));
    const toggle = screen.getByRole("switch", { name: "启用翻页效果" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);

    expect(toggle).not.toBeChecked();
    await waitFor(() => expect(JSON.parse(localStorage.getItem("humite-reader-settings:user-owner") ?? "null")).toMatchObject({
      pageTurnEnabled: false,
    }));
    expect(screen.getByText("关闭后直接切换页面")).toBeInTheDocument();
  });

  it("returns signed-in readers to the complete private catalog", async () => {
    render(
      <TestProviders initialPath="/reader/book-1">
        <Routes>
          <Route path="/reader/:bookId" element={<ReaderPage />} />
          <Route path="/library/all" element={<div>全部书籍页</div>} />
        </Routes>
      </TestProviders>,
    );
    await screen.findByRole("heading", { name: "灯下" });

    fireEvent.click(screen.getByRole("button", { name: "返回全部书籍" }));

    expect(await screen.findByText("全部书籍页")).toBeInTheDocument();
  });

  it("returns guest readers to the public library", async () => {
    sessionStorage.clear();
    render(
      <TestProviders initialPath="/reader/book-1">
        <Routes>
          <Route path="/reader/:bookId" element={<ReaderPage />} />
          <Route path="/library" element={<div>公开书库页</div>} />
        </Routes>
      </TestProviders>,
    );
    await screen.findByRole("heading", { name: "灯下" });

    fireEvent.click(screen.getByRole("button", { name: "返回书库" }));

    expect(await screen.findByText("公开书库页")).toBeInTheDocument();
  });

  it("renders English reader chrome, settings, themes, and demo surface when locale is en", async () => {
    render(
      <TestProviders locale="en" initialPath="/reader/book-1">
        <Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes>
      </TestProviders>,
    );
    expect(await screen.findByRole("heading", { name: "Under the Lamp" })).toBeInTheDocument();
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeInTheDocument();
    expect(screen.getByText("End of chapter")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to All Books" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    expect(await screen.findByText("Reading Settings")).toBeInTheDocument();
    expect(screen.getByText("Source Han Sans SC")).toBeInTheDocument();
    expect(screen.getByText("LXGW WenKai Screen")).toBeInTheDocument();
    expect(screen.getByText("Zhuque Fangsong")).toBeInTheDocument();
    expect(screen.getByText("Noto Serif SC")).toBeInTheDocument();
    expect(screen.getByText("Literata")).toBeInTheDocument();
    expect(screen.getByText("Follow system")).toBeInTheDocument();
    expect(screen.getByText("Paper")).toBeInTheDocument();
    expect(screen.getByText("Night")).toBeInTheDocument();
  });

  it("refetches localized 404 error detail and updates demo book title when switching locale live", async () => {
    vi.spyOn(api, "getBook").mockImplementation(async (bookId) => {
      const locale = getActiveLocale();
      if (bookId === "missing-book") {
        throw new ApiRequestError(locale === "en" ? "Book not found." : "未找到该书籍。", 404, "BOOK_NOT_FOUND");
      }
      return {
        id: bookId,
        fileId: bookId,
        title: locale === "en" ? "Under the Lamp" : "灯下",
        author: locale === "en" ? "Lin" : "林",
        description: "",
        format: "EPUB",
        coverUrl: "",
        progress: 0,
        wordCount: "",
        addedAt: "2026-08-18T00:00:00Z",
        libraryRoot: "",
        relativePath: "",
        fingerprint: "",
        status: "AVAILABLE",
        tags: [],
      };
    });

    const missingView = render(
      <TestProviders locale="zh-CN" initialPath="/reader/missing-book">
        <SiteLanguageMenu />
        <Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes>
      </TestProviders>,
    );
    expect(await screen.findByText(/未找到该书籍。/)).toBeInTheDocument();
    expect(screen.getByText("无法打开这本书")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    expect(await screen.findByText(/Book not found\./)).toBeInTheDocument();
    expect(screen.getByText("Unable to open this book")).toBeInTheDocument();
    expect(screen.queryByText(/未找到该书籍/)).not.toBeInTheDocument();
    missingView.unmount();

    sessionStorage.setItem("humite-demo-session", JSON.stringify({
      id: "user-owner", username: "owner", displayName: "林", role: "OWNER", mustChangePassword: false, preferredLanguage: "zh-CN",
    }));
    render(
      <TestProviders locale="zh-CN" initialPath="/reader/book-1">
        <SiteLanguageMenu />
        <Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes>
      </TestProviders>,
    );
    expect(await screen.findByRole("heading", { name: "灯下" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    expect(await screen.findByRole("heading", { name: "Under the Lamp" })).toBeInTheDocument();
  });

  it("keeps reader navigation visible when tapping the content area on mobile", async () => {
    const matchMediaSpy = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const { container } = render(
        <TestProviders initialPath="/reader/book-1">
          <Routes><Route path="/reader/:bookId" element={<ReaderPage />} /></Routes>
        </TestProviders>,
      );

      expect(await screen.findByRole("heading", { name: "灯下" })).toBeInTheDocument();
      const topNav = screen.getByRole("navigation", { name: "阅读器顶部导航" });
      const article = screen.getByRole("article", { name: "EPUB 阅读正文" });

      fireEvent.click(article);

      expect(topNav).toBeVisible();
      expect(container.querySelector("[data-reader-chrome-collapsed]")).toBeNull();
    } finally {
      matchMediaSpy.mockRestore();
    }
  });
});
