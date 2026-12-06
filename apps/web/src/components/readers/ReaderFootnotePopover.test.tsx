// 覆盖注释浮层在桌面弹层与移动端底部抽屉下的无裁切展示、交互关闭与无源页码文案行为。
// Covers desktop popover and unclipped mobile sheet footnote presentation, dismissal, and omission of source-page labels.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TestProviders } from "../../test/TestProviders";
import { ReaderFootnotePopover } from "./ReaderFootnotePopover";

function mockViewport(mobile: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: mobile,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}

describe("ReaderFootnotePopover", () => {
  afterEach(() => {
    cleanup();
    mockViewport(false);
    document.body.replaceChildren();
  });

  it("renders a full-width, flex-scrolling bottom sheet on mobile without clipping or source-page text", () => {
    mockViewport(true);
    const onClose = vi.fn();
    const onParentClick = vi.fn();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    const focusSpy = vi.spyOn(anchor, "focus");

    render(
      <TestProviders>
        <div onClick={onParentClick}>
          <ReaderFootnotePopover
            open
            onClose={onClose}
            anchorEl={anchor}
            footnote={{
              marker: "*",
              kind: "footnote",
              paragraphs: ["这是移动端注释内容，应该完整显示而不被裁切。"],
            }}
            theme={{ background: "#141413", foreground: "#FAF9F5", muted: "#A6A29A" }}
          />
        </div>
      </TestProviders>,
    );

    const dialog = screen.getByRole("dialog", { name: "文中注释 *" });
    expect(dialog).toHaveAttribute("data-footnote-presentation", "sheet");
    expect(dialog).toHaveTextContent("注释 *");
    expect(dialog).toHaveTextContent("这是移动端注释内容，应该完整显示而不被裁切。");
    expect(dialog).not.toHaveTextContent("原第");
    expect(dialog).toHaveStyle({ width: "100%", display: "flex", flexDirection: "column", boxSizing: "border-box" });

    fireEvent.click(dialog);
    expect(onParentClick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "关闭注释悬浮窗" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    anchor.remove();
  });

  it("renders a flex-bounded popover on desktop without source-page text", () => {
    mockViewport(false);
    const anchor = document.createElement("button");
    document.body.append(anchor);

    render(
      <TestProviders>
        <ReaderFootnotePopover
          open
          onClose={vi.fn()}
          anchorEl={anchor}
          footnote={{
            marker: "[3]",
            kind: "footnote",
            paragraphs: ["指一九五〇年夏季开始的土地改革。"],
          }}
          theme={{ background: "#FAF9F5", foreground: "#2A2722", muted: "#6B655B" }}
        />
      </TestProviders>,
    );

    const dialog = screen.getByRole("dialog", { name: "文中注释 [3]" });
    expect(dialog).not.toHaveAttribute("data-footnote-presentation", "sheet");
    expect(dialog).toHaveTextContent("注释 [3]");
    expect(dialog).toHaveTextContent("指一九五〇年夏季开始的土地改革。");
    expect(dialog).not.toHaveTextContent("原第");
    expect(dialog).toHaveStyle({ display: "flex", flexDirection: "column", boxSizing: "border-box" });
    const closeButton = screen.getByRole("button", { name: "关闭注释悬浮窗" });
    expect(closeButton).not.toHaveClass("bk-icon-button");
    expect(closeButton).toHaveStyle({ width: "24px", height: "24px" });
    anchor.remove();
  });
});
