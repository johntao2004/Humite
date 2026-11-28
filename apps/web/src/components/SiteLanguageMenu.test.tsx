import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/use-auth";
import { I18nProvider } from "../i18n/I18nContext";
import { GUEST_LANGUAGE_STORAGE_KEY } from "../i18n/locale-resolution";
import { HumiteThemeProvider } from "../theme/HumiteThemeProvider";
import { SiteLanguageMenu } from "./SiteLanguageMenu";

function makeAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: null,
    ready: true,
    sessionError: null,
    sessionFailure: null,
    retrySession: vi.fn(),
    login: vi.fn(),
    verifyLoginTwoFactor: vi.fn(),
    completeTwoFactorLogin: vi.fn(),
    setupOwner: vi.fn(),
    logout: vi.fn(),
    updateProfile: vi.fn(),
    updateLanguagePreference: vi.fn(),
    changePassword: vi.fn(),
    ...overrides,
  };
}

function renderLanguageMenu({
  authValue = makeAuthValue(),
  browserLanguages = ["zh-CN"],
  onError,
}: {
  authValue?: AuthContextValue;
  browserLanguages?: readonly string[];
  onError?: (message: string) => void;
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AuthContext.Provider value={authValue}>
          <I18nProvider browserLanguagesOverride={browserLanguages}>
            <HumiteThemeProvider>
              <SiteLanguageMenu onError={onError} />
            </HumiteThemeProvider>
          </I18nProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SiteLanguageMenu", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens on hover, closes on leave, and switches guest locale between zh-CN, en, and auto", async () => {
    renderLanguageMenu({ browserLanguages: ["zh-CN"] });

    const trigger = screen.getByRole("button", { name: "切换界面语言" });
    expect(trigger).toHaveAttribute("title", "自动 · 简体中文");

    fireEvent.mouseEnter(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "true"));
    fireEvent.mouseLeave(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"));

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    await waitFor(() => {
      expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBe("en");
      expect(document.documentElement.lang).toBe("en");
      expect(screen.getByRole("button", { name: "Switch language" })).toHaveAttribute("title", "English");
      expect(screen.queryByRole("menuitem")).toBeNull();
    });
    expect(document.body.textContent ?? "").not.toContain("自动");

    fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Auto" }));

    await waitFor(() => {
      expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull();
      expect(document.documentElement.lang).toBe("zh-CN");
      expect(screen.getByRole("button", { name: "切换界面语言" })).toHaveAttribute("title", "自动 · 简体中文");
      expect(screen.queryByRole("menuitem")).toBeNull();
    });
    expect(document.body.textContent ?? "").not.toContain("Auto");
  });

  it("persists signed-in user language preference and surfaces API errors via onError", async () => {
    const updateLanguagePreference = vi.fn().mockRejectedValueOnce(new Error("Preference save failed")).mockResolvedValueOnce({
      id: "u1",
      username: "owner",
      displayName: "Owner",
      role: "OWNER",
      mustChangePassword: false,
      preferredLanguage: "en",
    });
    const onError = vi.fn();

    renderLanguageMenu({
      authValue: makeAuthValue({
        user: {
          id: "u1",
          username: "owner",
          displayName: "Owner",
          role: "OWNER",
          mustChangePassword: false,
          preferredLanguage: null,
        },
        updateLanguagePreference,
      }),
      browserLanguages: ["zh-CN"],
      onError,
    });

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    await waitFor(() => {
      expect(updateLanguagePreference).toHaveBeenCalledWith("en");
      expect(onError).toHaveBeenCalledWith("Preference save failed");
    });

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => expect(updateLanguagePreference).toHaveBeenCalledTimes(2));
    expect(onError).toHaveBeenLastCalledWith("");
  });
});
