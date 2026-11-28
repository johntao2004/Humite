import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUEST_LANGUAGE_STORAGE_KEY } from "../i18n/locale-resolution";
import { TestProviders } from "../test/TestProviders";
import { AuthFrame } from "./AuthFrame";

const originalMatchMedia = window.matchMedia;

function mockMobileViewport(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === "(max-width: 767.95px)" ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("AuthFrame", () => {
  beforeEach(() => {
    localStorage.clear();
    mockMobileViewport(false);
  });

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
    vi.restoreAllMocks();
  });

  it("renders Chinese and English chrome, and lets guests switch language live", async () => {
    render(
      <TestProviders locale="zh-CN">
        <AuthFrame title="登录">
          <div>Form body</div>
        </AuthFrame>
      </TestProviders>,
    );

    expect(screen.getByAltText("秋日山川湖畔书房")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回首页" })).toHaveAttribute("href", "/library");
    expect(screen.getByRole("button", { name: "切换全站主题" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    await waitFor(() => {
      expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBe("en");
      expect(document.documentElement.lang).toBe("en");
      expect(screen.getByAltText("Autumn lakeside mountain study")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/library");
      expect(screen.getByRole("button", { name: "Switch site theme" })).toBeInTheDocument();
    });
  });

  it("keeps zero navigation links when setupLocked is true even with language and theme switchers", () => {
    render(
      <TestProviders locale="en">
        <AuthFrame title="Initial Setup" setupLocked>
          <div>Setup body</div>
        </AuthFrame>
      </TestProviders>,
    );

    expect(screen.getByRole("heading", { name: "Initial Setup" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch language" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch site theme" })).toBeInTheDocument();
    expect(document.querySelector('a[href="/library"]')).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/login"]')).not.toBeInTheDocument();
  });

  it("hides the duplicate back-home button on mobile viewports", () => {
    mockMobileViewport(true);
    render(
      <TestProviders locale="en">
        <AuthFrame title="Sign In">
          <div>Form body</div>
        </AuthFrame>
      </TestProviders>,
    );

    expect(screen.queryByRole("link", { name: "Back to home" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch language" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch site theme" })).toBeInTheDocument();
  });
});
