// 模拟渲染异常并检查可恢复界面，避免组件失败后只留下空白页面。
// Simulates render failure and checks a recovery surface rather than a blank page.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiRequestError } from "../api/errors";
import { useI18n } from "../i18n/I18nContext";
import { TestProviders } from "../test/TestProviders";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { SiteLanguageMenu } from "./SiteLanguageMenu";

it("renders a recovery action instead of a blank page after a render failure", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  function Broken(): never { throw new Error("render failure"); }
  try {
    render(<TestProviders><AppErrorBoundary><Broken /></AppErrorBoundary></TestProviders>);
    expect(screen.getByRole("heading", { level: 1, name: "页面暂时无法显示" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新加载" })).toBeInTheDocument();
  } finally { error.mockRestore(); }
});

it("localizes render and chunk-load failures in English and reacts to locale updates", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  function BrokenChunk(): never { throw new Error("Failed to fetch dynamically imported module"); }
  function LocaleControls() {
    const { setGuestLocale } = useI18n();
    return <button type="button" onClick={() => setGuestLocale("zh-CN")}>switch-zh</button>;
  }
  try {
    localStorage.clear();
    render(
      <TestProviders locale="en">
        <LocaleControls />
        <AppErrorBoundary>
          <BrokenChunk />
        </AppErrorBoundary>
      </TestProviders>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Page temporarily unavailable" })).toBeInTheDocument();
    expect(screen.getByText("Reason: Failed to load page assets. Please reload the page.")).toBeInTheDocument();
    expect(screen.getByText("Error code: PAGE_MODULE_LOAD_FAILED")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "switch-zh" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: "页面暂时无法显示" })).toBeInTheDocument();
      expect(screen.getByText("原因：页面资源加载失败，请重新加载页面。")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "重新加载" })).toBeInTheDocument();
    });
  } finally {
    localStorage.clear();
    error.mockRestore();
  }
});

it("re-localizes cached ApiRequestError fallback reason on live locale switch", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  function BrokenApi(): never {
    throw new ApiRequestError("", 500, "INTERNAL");
  }
  try {
    localStorage.clear();
    const { container } = render(
      <TestProviders locale="zh-CN">
        <SiteLanguageMenu />
        <AppErrorBoundary>
          <BrokenApi />
        </AppErrorBoundary>
      </TestProviders>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "服务器异常" })).toBeInTheDocument();
    expect(container.querySelector(".http-error-reason")?.textContent).toBe("原因：请求失败，请稍后重试。");

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 2, name: "Server error" })).toBeInTheDocument();
      expect(container.querySelector(".http-error-reason")?.textContent).toBe("Reason: Request failed. Please try again later.");
      expect(document.body.textContent?.replace(/简体中文/g, "")).not.toMatch(/[\u4e00-\u9fff]/);
    });
  } finally {
    localStorage.clear();
    error.mockRestore();
  }
});
