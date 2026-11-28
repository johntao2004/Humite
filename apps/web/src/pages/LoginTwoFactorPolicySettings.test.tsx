import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError } from "../api/client";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { I18nProvider } from "../i18n/I18nContext";
import { TestProviders } from "../test/TestProviders";
import { HumiteThemeProvider } from "../theme/HumiteThemeProvider";
import { LoginTwoFactorPolicySettings } from "./LoginTwoFactorPolicySettings";

let role: "OWNER" | "ADMIN" = "OWNER";

vi.mock("../auth/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAuth: () => ({ user: { id: "owner-1", role } }),
}));

describe("LoginTwoFactorPolicySettings", () => {
  beforeEach(() => {
    role = "OWNER";
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("saves the owner toggle using optimistic revision and invalidates account 2FA status", async () => {
    vi.spyOn(api, "loginTwoFactorPolicy").mockResolvedValue({ enabled: false, configured: true, revision: 2 });
    const save = vi.spyOn(api, "saveLoginTwoFactorPolicy").mockResolvedValue({ enabled: true, configured: true, revision: 3 });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <I18nProvider browserLanguagesOverride={["zh-CN"]}>
            <HumiteThemeProvider>
              <LoginTwoFactorPolicySettings />
            </HumiteThemeProvider>
          </I18nProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const toggle = await screen.findByRole("switch", { name: "启用登录二次验证" });
    const header = screen.getByTestId("login-two-factor-policy-header");
    expect(getComputedStyle(header).flexDirection).toBe("row");
    expect(header.closest(".bk-settings-card")).not.toBeNull();

    fireEvent.click(toggle);
    await waitFor(() => expect(save).toHaveBeenCalledWith(true, 2));
    await waitFor(() => expect(toggle).toBeChecked());
    expect(await screen.findByText("已自动保存")).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["account-two-factor-status"] });
  });

  it("disables enabling when server encryption key is unconfigured and displays env var warning", async () => {
    vi.spyOn(api, "loginTwoFactorPolicy").mockResolvedValue({ enabled: false, configured: false, revision: 0 });
    render(<TestProviders locale="en"><LoginTwoFactorPolicySettings /></TestProviders>);

    expect(await screen.findByRole("heading", { name: "Sign-In Two-Factor Verification" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Enable sign-in two-factor verification" })).toBeDisabled();
    expect(screen.getByText(/Set HUMITE_TWO_FACTOR_ENCRYPTION_KEY on the server and restart before enabling sign-in two-factor verification\./)).toBeInTheDocument();
  });

  it("keeps administrators read-only", async () => {
    role = "ADMIN";
    vi.spyOn(api, "loginTwoFactorPolicy").mockResolvedValue({ enabled: true, configured: true, revision: 1 });
    render(<TestProviders><LoginTwoFactorPolicySettings /></TestProviders>);

    const toggle = await screen.findByRole("switch", { name: "启用登录二次验证" });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
  });

  it("invalidates stale revision on 409 conflict and updates fallback save errors live on locale switch", async () => {
    const fetchPolicy = vi.spyOn(api, "loginTwoFactorPolicy")
      .mockResolvedValueOnce({ enabled: false, configured: true, revision: 1 })
      .mockResolvedValueOnce({ enabled: true, configured: true, revision: 2 });
    vi.spyOn(api, "saveLoginTwoFactorPolicy")
      .mockRejectedValueOnce(new ApiRequestError("策略已更新，请重试。", 409, "LOGIN_TWO_FACTOR_POLICY_CONFLICT"))
      .mockRejectedValueOnce("non-error");

    render(
      <TestProviders locale="zh-CN">
        <SiteLanguageMenu />
        <LoginTwoFactorPolicySettings />
      </TestProviders>,
    );

    const toggle = await screen.findByRole("switch", { name: "启用登录二次验证" });
    fireEvent.click(toggle);

    expect(await screen.findByText("策略已更新，请重试。")).toBeInTheDocument();
    await waitFor(() => expect(fetchPolicy).toHaveBeenCalledTimes(2));

    fireEvent.click(toggle);
    expect(await screen.findByText("保存失败")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Sign-In Two-Factor Verification" })).toBeInTheDocument();
      expect(screen.getByText("Failed to save.")).toBeInTheDocument();
    });
  });
});
