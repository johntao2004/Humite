// 检查紧凑阅读菜单与桌面操作行可达，并沿用全局页面框架。
// Checks compact-reader menu and desktop-action reachability within the shared page frame.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TestProviders } from "../../test/TestProviders";
import { ReaderTopBar } from "./ReaderTopBar";

function renderTopBar(format: "EPUB" | "PDF") {
  return render(
    <TestProviders>
      <ReaderTopBar
        title="山川与灯火"
        format={format}
        progressPercent={12}
        tableOfContentsAvailable={format === "EPUB"}
        bookmarked={false}
        bookmarkBusy={false}
        onBack={vi.fn()}
        onOpenTableOfContents={vi.fn()}
        onToggleBookmark={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenNotes={vi.fn()}
      />
    </TestProviders>,
  );
}

describe("ReaderTopBar", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["EPUB", "PDF"] as const)("uses the shared reader navigation layout for %s", (format) => {
    renderTopBar(format);

    const navigation = screen.getByRole("navigation", { name: "阅读器顶部导航" });
    expect(navigation.closest("section")).toHaveAttribute("data-reader-layout", "shared");
    expect(navigation.closest("section")).toHaveAttribute("data-reader-format", format);
    expect(navigation.closest("section")).toHaveClass("bk-top-nav", "bk-reader-control-bar");
    const backButton = screen.getByRole("button", { name: "返回书库" });
    expect(backButton).toHaveClass("bk-button-outlined", "ant-btn-default");
    expect(backButton).not.toHaveClass("ant-btn-text");
    expect(screen.getByRole("button", { name: "阅读设置" })).toHaveClass("ant-btn-text");
    expect(screen.getByRole("button", { name: "更多阅读操作" })).toHaveClass("ant-btn-text");
  });

  it("keeps directory, bookmark and notes reachable from the compact reader menu", () => {
    renderTopBar("EPUB");
    fireEvent.click(screen.getByRole("button", { name: "更多阅读操作" }));

    expect(screen.getByRole("menuitem", { name: "目录" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "添加书签" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "本书笔记" })).toBeInTheDocument();
  });

  it("keeps the full action row available on desktop", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    renderTopBar("EPUB");

    expect(screen.getByRole("button", { name: "打开目录" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "切换书签" })).toBeInTheDocument();
    const notesButton = screen.getByRole("button", { name: "打开笔记" });
    expect(notesButton).toBeInTheDocument();
    expect(notesButton.querySelector(".bk-icon")).toHaveAttribute("data-optical-scale", "0.89");
    expect(screen.queryByRole("button", { name: "更多阅读操作" })).not.toBeInTheDocument();
  });

  it("uses the same page frame as the global navigation", () => {
    renderTopBar("PDF");

    expect(screen.getByRole("navigation", { name: "阅读器顶部导航" })).toHaveStyle({ width: "100%", maxWidth: "none" });
    const titleEl = screen.getByText("山川与灯火");
    expect(titleEl).toHaveClass("bk-typography-subtitle1");
    expect(titleEl.parentElement).toHaveStyle({ flex: "1 1 0%" });
    expect(screen.queryByText(/已读|顾远|PDF/)).not.toBeInTheDocument();
    const titleClass = Array.from(titleEl.classList).find((name) => name.startsWith("bk-sx-"));
    expect(titleClass).toBeDefined();
    const styles = Array.from(document.head.querySelectorAll("style[data-humite-sx]"))
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(styles).toContain(`@media (min-width: 0px){.${titleClass}{font-size: 16px;}}`);
    expect(styles).toContain(`@media (min-width: 768px){.${titleClass}{font-size: 18px;}}`);
  });

  it("renders English reader top bar navigation and menu items when locale is en", () => {
    render(
      <TestProviders locale="en">
        <ReaderTopBar
          title="Sample Book"
          format="EPUB"
          progressPercent={12}
          tableOfContentsAvailable
          bookmarked={false}
          bookmarkBusy={false}
          onBack={vi.fn()}
          onOpenTableOfContents={vi.fn()}
          onToggleBookmark={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenNotes={vi.fn()}
        />
      </TestProviders>,
    );
    expect(screen.getByRole("navigation", { name: "Reader top navigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to Library" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reading settings" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More reading actions" }));
    expect(screen.getByRole("menuitem", { name: "Contents" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Add bookmark" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Book Notes" })).toBeInTheDocument();
  });
});
