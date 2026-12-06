// 覆盖真实/演示登录边界、初始化与注册入口条件，问候辅助函数测试不代表页面显示问候。
// Covers real/demo login boundaries and setup/signup availability; greeting-helper tests do not imply visible greeting copy.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, vi } from "vitest";
import { api, ApiRequestError } from "../api/client";
import { TestProviders } from "../test/TestProviders";
import { getLoginDefaults, LoginPage } from "./LoginPage";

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

describe("LoginPage", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    mockMobileViewport(false);
  });
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([false, true])("redirects an existing session on /login/ (temporary=%s)", async (temporary) => {
    sessionStorage.setItem("humite-demo-session", JSON.stringify({id:"entry-test",username:"owner",displayName:"Owner",role:"OWNER",mustChangePassword:temporary}));
    render(<TestProviders initialPath="/login/"><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/library" element={<div>已进入首页</div>} />
      <Route path="/change-password" element={<div>需要首次改密</div>} />
    </Routes></TestProviders>);
    expect(await screen.findByText(temporary ? "需要首次改密" : "已进入首页")).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:/^登录$/})).not.toBeInTheDocument();
  });

  it("never invents a database password outside demo mode", () => {
    expect(getLoginDefaults(false)).toEqual({
      username: "",
      password: "",
      hint: "",
    });
    expect(getLoginDefaults(true).password).toBe("humite-demo");
  });

  it("logs into the demo owner account", async () => {
    render(
      <TestProviders initialPath="/login">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/library" element={<div>书库已打开</div>} />
        </Routes>
      </TestProviders>,
    );

    expect(screen.queryByText("登录后继续阅读、整理藏书，或管理家庭成员。")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(screen.getByText("书库已打开")).toBeInTheDocument());
    expect(sessionStorage.getItem("humite-demo-session")).toContain('"role":"OWNER"');
  });

  it("does not offer owner initialization after setup has completed", async () => {
    vi.spyOn(api, "getSetupStatus").mockResolvedValue({ initialized: true });

    render(<TestProviders initialPath="/login"><LoginPage /></TestProviders>);

    await waitFor(() => expect(api.getSetupStatus).toHaveBeenCalled());
    expect(screen.queryByRole("link", { name: "创建站点所有者账户" })).not.toBeInTheDocument();
  });

  it("offers owner initialization only when setup is still required", async () => {
    vi.spyOn(api, "getSetupStatus").mockResolvedValue({ initialized: false });

    render(<TestProviders initialPath="/login"><LoginPage /></TestProviders>);

    expect(await screen.findByRole("link", { name: "创建站点所有者账户" })).toHaveAttribute("href", "/setup");
  });
  it("offers registration when enabled and always provides a return route", async () => {
    vi.spyOn(api, "registrationStatus").mockResolvedValue({ registrationEnabled: true });
    render(<TestProviders initialPath="/login"><LoginPage /></TestProviders>);
    expect(screen.getByRole("link", { name: "返回首页" })).toHaveAttribute("href", "/library");
    expect(await screen.findByRole("link", { name: "注册账户" })).toHaveAttribute("href", "/register");
  });

  it("hides the duplicate return link on mobile while keeping the brand title linked to /library", async () => {
    mockMobileViewport(true);
    vi.spyOn(api, "getSetupStatus").mockResolvedValue({ initialized: true });
    render(<TestProviders initialPath="/login"><LoginPage /></TestProviders>);
    await waitFor(() => expect(api.getSetupStatus).toHaveBeenCalled());
    expect(screen.queryByRole("link", { name: "返回首页" })).not.toBeInTheDocument();
    const brandLinks = screen.getAllByRole("link", { name: "Humite" });
    expect(brandLinks.length).toBeGreaterThanOrEqual(1);
    brandLinks.forEach((link) => expect(link).toHaveAttribute("href", "/library"));
  });

  it("renders English login labels, demo hint, links, and toggles password visibility", async () => {
    vi.spyOn(api, "getSetupStatus").mockResolvedValue({ initialized: false });
    vi.spyOn(api, "registrationStatus").mockResolvedValue({ registrationEnabled: true });

    expect(getLoginDefaults(true, "en")).toEqual({
      username: "owner",
      password: "humite-demo",
      hint: "In-memory demo mode: owner / humite-demo",
    });

    render(<TestProviders initialPath="/login" locale="en"><LoginPage /></TestProviders>);

    expect(screen.getByRole("heading", { name: "Sign In" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Username/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Password/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/library");
    const forgotPasswordLink = screen.getByRole("link", { name: "Forgot password?" });
    expect(forgotPasswordLink).toHaveAttribute("href", "/forgot-password");
    expect(forgotPasswordLink).toHaveClass("bk-auth-link");
    expect(await screen.findByRole("link", { name: "Create site owner account" })).toHaveAttribute("href", "/setup");
    expect(await screen.findByRole("link", { name: "Create account" })).toHaveAttribute("href", "/register");
    expect(screen.getByText("In-memory demo mode: owner / humite-demo")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show password" });
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Hide password" })).toBeInTheDocument();
  });

  it("updates non-Error sign-in fallback alert live when switching SiteLanguageMenu", async () => {
    vi.spyOn(api, "login").mockRejectedValueOnce("non-error-failure");
    render(<TestProviders initialPath="/login" locale="zh-CN"><LoginPage /></TestProviders>);

    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("登录失败");

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Sign in failed");
      expect(alert.textContent).not.toMatch(/[\u3400-\u9FFF]/);
    });
  });

  it("handles bound 2FA login challenge with OTP auto-submit, invalid code retry, recovery code toggle, cancel, and expired session reset", async () => {
    const ownerUser = {
      id: "user-owner",
      username: "owner",
      displayName: "站点所有者",
      role: "OWNER" as const,
      mustChangePassword: false,
      preferredLanguage: null,
    };
    vi.spyOn(api, "login").mockResolvedValue({ requiresTwoFactor: true, bound: true, enrollmentRequired: false });
    const verifySpy = vi.spyOn(api, "verifyLoginTwoFactor")
      .mockRejectedValueOnce(new ApiRequestError("动态验证码无效。", 400, "TWO_FACTOR_INVALID"))
      .mockResolvedValueOnce(ownerUser);
    const cancelSpy = vi.spyOn(api, "cancelLoginTwoFactor").mockResolvedValue(undefined);

    const view = render(
      <TestProviders initialPath="/login">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/library" element={<div>书库已打开</div>} />
        </Routes>
      </TestProviders>,
    );

    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    expect(await screen.findByRole("heading", { name: "二次身份验证" })).toBeInTheDocument();
    expect(sessionStorage.getItem("humite-demo-session")).toBeNull();

    const otpGroup = screen.getByRole("group", { name: "6 位动态验证码" });
    fireEvent.input(within(otpGroup).getAllByRole("textbox")[0], { target: { value: "111111" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("动态验证码无效。");
    expect(verifySpy).toHaveBeenCalledWith("111111", false);
    expect(sessionStorage.getItem("humite-demo-session")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "改用备用验证码" }));
    const submitBtn = screen.getByRole("button", { name: "验证并登录" });
    expect(submitBtn).toBeDisabled();
    const recoveryInput = screen.getByRole("textbox", { name: "32 位备用验证码" });
    fireEvent.paste(recoveryInput, {
      clipboardData: { getData: () => "01234567-89abcdef-01234567-89abcdef" },
    });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    await waitFor(() => expect(verifySpy).toHaveBeenLastCalledWith("0123456789ABCDEF0123456789ABCDEF", true));
    expect(await screen.findByText("书库已打开")).toBeInTheDocument();
    view.unmount();

    sessionStorage.clear();
    vi.spyOn(api, "login").mockResolvedValue({ requiresTwoFactor: true, bound: true, enrollmentRequired: false });
    vi.spyOn(api, "verifyLoginTwoFactor").mockRejectedValueOnce(
      new ApiRequestError("登录验证已过期，请重新登录。", 401, "TWO_FACTOR_LOGIN_EXPIRED"),
    );

    render(
      <TestProviders initialPath="/login">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/library" element={<div>书库已打开</div>} />
        </Routes>
      </TestProviders>,
    );

    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    expect(await screen.findByRole("heading", { name: "二次身份验证" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返回账号密码登录" }));
    await waitFor(() => expect(cancelSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("heading", { name: "登录" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: "humite-demo" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    const otpGroup2 = await screen.findByRole("group", { name: "6 位动态验证码" });
    fireEvent.input(within(otpGroup2).getAllByRole("textbox")[0], { target: { value: "222222" } });
    expect(await screen.findByRole("heading", { name: "登录" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("登录验证已过期，请重新登录。");
  });

  it("handles unbound step-up enrollment during login, requires backup code download, and respects mustChangePassword", async () => {
    const tempUser = {
      id: "user-member",
      username: "member",
      displayName: "成员",
      role: "MEMBER" as const,
      mustChangePassword: true,
      preferredLanguage: null,
    };
    vi.spyOn(api, "login").mockResolvedValue({ requiresTwoFactor: true, bound: false, enrollmentRequired: true });
    const beginSpy = vi.spyOn(api, "beginLoginTwoFactorEnrollment")
      .mockRejectedValueOnce(new Error("生成失败"))
      .mockResolvedValueOnce({
        id: "login-enroll-1",
        secret: "LOGINSECRET123",
        uri: "otpauth://totp/Humite:member?secret=LOGINSECRET123",
        expiresAt: Date.now() + 600_000,
      });
    const confirmSpy = vi.spyOn(api, "confirmLoginTwoFactorEnrollment").mockResolvedValue({
      recoveryCodes: ["AAAA1111-BBBB2222-CCCC3333-DDDD4444"],
      user: tempUser,
    });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:login-backup"), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    render(
      <TestProviders initialPath="/login">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/change-password" element={<div>需要首次改密</div>} />
          <Route path="/library" element={<div>书库已打开</div>} />
        </Routes>
      </TestProviders>,
    );

    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    expect(await screen.findByText("生成失败")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByLabelText("身份验证器绑定密钥")).toHaveValue("LOGINSECRET123");
    expect(beginSpy).toHaveBeenCalledTimes(2);

    const otpGroup = screen.getByRole("group", { name: "6 位动态验证码" });
    fireEvent.input(within(otpGroup).getAllByRole("textbox")[0], { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: "确认绑定" }));

    expect(await screen.findByLabelText("备用验证码")).toHaveValue("AAAA1111-BBBB2222-CCCC3333-DDDD4444");
    expect(confirmSpy).toHaveBeenCalledWith("login-enroll-1", "654321");
    expect(sessionStorage.getItem("humite-demo-session")).toBeNull();

    const continueBtn = screen.getByRole("button", { name: "已保存，继续进入" });
    expect(continueBtn).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "下载备用验证码" }));
    expect(continueBtn).toBeEnabled();
    fireEvent.click(continueBtn);

    expect(await screen.findByText("需要首次改密")).toBeInTheDocument();
  });

  it("localizes 2FA login challenge in English and updates non-Error fallback live on locale switch", async () => {
    vi.spyOn(api, "login").mockResolvedValue({ requiresTwoFactor: true, bound: true, enrollmentRequired: false });
    vi.spyOn(api, "verifyLoginTwoFactor").mockRejectedValueOnce("non-error-2fa");

    render(<TestProviders initialPath="/login" locale="zh-CN"><LoginPage /></TestProviders>);
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    const otpGroup = await screen.findByRole("group", { name: "6 位动态验证码" });
    fireEvent.input(within(otpGroup).getAllByRole("textbox")[0], { target: { value: "123456" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("登录失败");

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Two-Factor Verification" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Sign in failed");
    });
  });

  it("allows cancelling while unbound 2FA enrollment QR is loading and ignores stale enrollment responses", async () => {
    vi.spyOn(api, "login").mockResolvedValue({ requiresTwoFactor: true, bound: false, enrollmentRequired: true });
    let resolveEnroll!: (value: { id: string; secret: string; uri: string; expiresAt: number }) => void;
    const beginSpy = vi.spyOn(api, "beginLoginTwoFactorEnrollment").mockImplementation(
      () => new Promise((resolve) => {
        resolveEnroll = resolve;
      }),
    );
    let resolveCancel!: () => void;
    const cancelSpy = vi.spyOn(api, "cancelLoginTwoFactor").mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveCancel = resolve;
      }),
    );

    render(<TestProviders initialPath="/login"><LoginPage /></TestProviders>);
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    expect(await screen.findByRole("status", { name: "正在生成绑定二维码…" })).toBeInTheDocument();
    expect(beginSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "返回账号密码登录" }));
    await waitFor(() => expect(cancelSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: /^(Retry|重试)$/ })).toBeNull();
    expect(screen.getByRole("status", { name: "正在生成绑定二维码…" })).toBeInTheDocument();

    resolveCancel();
    expect(await screen.findByRole("heading", { name: "登录" })).toBeInTheDocument();

    resolveEnroll({
      id: "stale-enroll-1",
      secret: "STALESECRET123",
      uri: "otpauth://totp/Humite:owner?secret=STALESECRET123",
      expiresAt: Date.now() + 600_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByRole("heading", { name: "登录" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "绑定身份验证器" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("身份验证器绑定密钥")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
