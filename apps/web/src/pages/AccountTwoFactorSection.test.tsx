import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { vaultAccessApi, type TwoFactorStatus } from "../features/vault/access-api";
import { TestProviders } from "../test/TestProviders";
import { AccountTwoFactorSection } from "./AccountTwoFactorSection";

let role: "OWNER" | "ADMIN" | "MEMBER" = "MEMBER";

vi.mock("../auth/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAuth: () => ({ user: { id: "user-member", username: "member", displayName: "成员", role } }),
}));

const statusOf = (overrides: Partial<TwoFactorStatus> = {}): TwoFactorStatus => ({
  enabled: false,
  configured: true,
  bound: false,
  verified: false,
  expiresAt: 0,
  loginTwoFactorEnabled: false,
  ...overrides,
});

const fillOtp = async (value: string, label = "6 位动态验证码") => {
  const group = await screen.findByRole("group", { name: label });
  await waitFor(() => expect(group).toBeVisible());
  fireEvent.input(within(group).getAllByRole("textbox")[0], { target: { value } });
};

describe("AccountTwoFactorSection", () => {
  beforeEach(() => {
    role = "MEMBER";
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("allows a MEMBER to bind 2FA and download backup codes even when Vault is disabled without calling lock", async () => {
    const lockSpy = vi.spyOn(vaultAccessApi, "lock");
    const statusSpy = vi.spyOn(vaultAccessApi, "status").mockResolvedValue(statusOf({ enabled: false, bound: false }));
    const beginSpy = vi.spyOn(vaultAccessApi, "begin").mockResolvedValue({
      id: "enroll-1",
      secret: "MANUALSECRETKEY1",
      uri: "otpauth://totp/Humite:member?secret=MANUALSECRETKEY1",
      expiresAt: Date.now() + 600_000,
    });
    const confirmSpy = vi.spyOn(vaultAccessApi, "confirm").mockResolvedValue({
      recoveryCodes: ["AAAA1111-BBBB2222-CCCC3333-DDDD4444", "EEEE5555-FFFF6666-00007777-88889999"],
    });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:backup"), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    render(<TestProviders><AccountTwoFactorSection /></TestProviders>);

    expect(await screen.findByText("尚未绑定身份验证器。")).toBeInTheDocument();
    expect(lockSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^当前登录密码/), { target: { value: "member-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "获取绑定二维码" }));

    expect(await screen.findByLabelText("身份验证器绑定密钥")).toHaveValue("MANUALSECRETKEY1");
    expect(beginSpy).toHaveBeenCalledWith("member-pass");

    await fillOtp("123456");
    fireEvent.click(screen.getByRole("button", { name: "确认绑定" }));

    expect(await screen.findByLabelText("备用验证码")).toHaveValue(
      "AAAA1111-BBBB2222-CCCC3333-DDDD4444\nEEEE5555-FFFF6666-00007777-88889999",
    );
    expect(confirmSpy).toHaveBeenCalledWith("enroll-1", "123456");
    expect(screen.getByRole("button", { name: "我已保存备用验证码" })).toBeDisabled();

    statusSpy.mockResolvedValue(statusOf({ bound: true, loginTwoFactorEnabled: true }));
    fireEvent.click(screen.getByRole("button", { name: "下载备用验证码" }));
    fireEvent.click(screen.getByRole("button", { name: "我已保存备用验证码" }));

    expect(await screen.findByText("已绑定身份验证器。")).toBeInTheDocument();
    expect(screen.getByText("当前站点已开启登录二次验证，登录时需要输入动态验证码或备用验证码。")).toBeInTheDocument();
    expect(lockSpy).not.toHaveBeenCalled();
  });

  it("supports bound status, login policy hint, and inline recovery-code rebinding", async () => {
    const statusSpy = vi.spyOn(vaultAccessApi, "status").mockResolvedValue(
      statusOf({ bound: true, loginTwoFactorEnabled: true }),
    );
    const resetSpy = vi.spyOn(vaultAccessApi, "reset").mockResolvedValue(undefined);

    render(<TestProviders><AccountTwoFactorSection /></TestProviders>);

    expect(await screen.findByText("已绑定身份验证器。")).toBeInTheDocument();
    expect(screen.getByText("当前站点已开启登录二次验证，登录时需要输入动态验证码或备用验证码。")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重新绑定身份验证器" }));
    fireEvent.click(screen.getByRole("button", { name: "改用备用验证码" }));

    const submitBtn = screen.getByRole("button", { name: "验证并重新绑定" });
    expect(submitBtn).toHaveAttribute("data-intent", "danger");
    expect(submitBtn).toBeDisabled();

    const recoveryInput = screen.getByRole("textbox", { name: "32 位备用验证码" });
    fireEvent.paste(recoveryInput, { clipboardData: { getData: () => "01234567-89abcdef-01234567-89abcdef" } });
    fireEvent.change(screen.getByLabelText(/^当前登录密码/), { target: { value: "member-pass" } });
    expect(submitBtn).toBeEnabled();

    statusSpy.mockResolvedValue(statusOf({ bound: false, loginTwoFactorEnabled: true }));
    fireEvent.click(submitBtn);

    await waitFor(() => expect(resetSpy).toHaveBeenCalledWith("member-pass", "0123456789ABCDEF0123456789ABCDEF", true));
    expect(await screen.findByText("旧绑定已解除，请立即扫描新二维码完成重新绑定。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "获取绑定二维码" })).toBeInTheDocument();
  });

  it("shows unconfigured warning without bind or reset controls", async () => {
    vi.spyOn(vaultAccessApi, "status").mockResolvedValue(statusOf({ configured: false }));
    render(<TestProviders><AccountTwoFactorSection /></TestProviders>);
    expect(await screen.findByText(/HUMITE_TWO_FACTOR_ENCRYPTION_KEY/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "获取绑定二维码" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新绑定身份验证器" })).not.toBeInTheDocument();
  });

  it("retries load errors and updates fallback errors live on locale switch", async () => {
    vi.spyOn(vaultAccessApi, "status")
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(statusOf({ bound: false }));
    vi.spyOn(vaultAccessApi, "begin").mockRejectedValueOnce("non-error");

    render(
      <TestProviders locale="zh-CN">
        <SiteLanguageMenu />
        <AccountTwoFactorSection />
      </TestProviders>,
    );

    expect(await screen.findByText("无法读取两步验证状态，请刷新重试。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByText("尚未绑定身份验证器。")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^当前登录密码/), { target: { value: "member-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "获取绑定二维码" }));
    expect(await screen.findByText("操作失败，请重试。")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Two-Factor Authentication (2FA)" })).toBeInTheDocument();
      expect(screen.getByText("Operation failed. Please try again.")).toBeInTheDocument();
    });
  });

  it("does not steal focus onto OTP or recovery cells past Current Password when opening Rebind mode", async () => {
    vi.spyOn(vaultAccessApi, "status").mockResolvedValue(statusOf({ bound: true, loginTwoFactorEnabled: false }));

    render(<TestProviders><AccountTwoFactorSection /></TestProviders>);

    const rebindButton = await screen.findByRole("button", { name: "重新绑定身份验证器" });
    fireEvent.click(rebindButton);

    expect(screen.getByLabelText(/^当前登录密码/)).toBeInTheDocument();
    const otpGroup = screen.getByRole("group", { name: "6 位动态验证码" });
    expect(within(otpGroup).getAllByRole("textbox")).toHaveLength(6);
    expect(otpGroup.contains(document.activeElement)).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "改用备用验证码" }));
    const recoveryInput = screen.getByRole("textbox", { name: "32 位备用验证码" });
    expect(document.activeElement).not.toBe(recoveryInput);
  });

  it("guards handleConfirm and handleRebind against same-tick double submits", async () => {
    const statusSpy = vi.spyOn(vaultAccessApi, "status").mockResolvedValue(statusOf({ bound: false }));
    vi.spyOn(vaultAccessApi, "begin").mockResolvedValue({
      id: "enroll-race-1",
      secret: "MANUALSECRETKEY1",
      uri: "otpauth://totp/Humite:member?secret=MANUALSECRETKEY1",
      expiresAt: Date.now() + 600_000,
    });
    let resolveConfirm!: (value: { recoveryCodes: string[] }) => void;
    const confirmSpy = vi.spyOn(vaultAccessApi, "confirm").mockImplementation(
      () => new Promise((resolve) => {
        resolveConfirm = resolve;
      }),
    );

    const view = render(<TestProviders locale="en"><AccountTwoFactorSection /></TestProviders>);
    expect(await screen.findByText("No authenticator bound yet.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Current Sign-In Password/), { target: { value: "member-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Get Setup QR Code" }));
    expect(await screen.findByLabelText("Authenticator setup key")).toHaveValue("MANUALSECRETKEY1");

    await fillOtp("123456", "6-digit verification code");
    const confirmBtn = screen.getByRole("button", { name: "Confirm Binding" });
    const confirmForm = confirmBtn.closest("form");
    expect(confirmForm).not.toBeNull();
    await act(async () => {
      confirmForm!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      confirmForm!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveConfirm({ recoveryCodes: ["AAAA1111-BBBB2222-CCCC3333-DDDD4444"] });
    });
    expect(await screen.findByLabelText("Backup codes")).toHaveValue("AAAA1111-BBBB2222-CCCC3333-DDDD4444");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    view.unmount();

    statusSpy.mockResolvedValue(statusOf({ bound: true, loginTwoFactorEnabled: false }));
    let resolveReset!: () => void;
    const resetSpy = vi.spyOn(vaultAccessApi, "reset").mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveReset = resolve;
      }),
    );

    render(<TestProviders locale="en"><AccountTwoFactorSection /></TestProviders>);
    fireEvent.click(await screen.findByRole("button", { name: "Rebind Authenticator" }));
    fireEvent.change(screen.getByLabelText(/^Current Sign-In Password/), { target: { value: "member-pass" } });
    await fillOtp("654321", "6-digit verification code");

    const rebindBtn = screen.getByRole("button", { name: "Verify & Rebind" });
    const rebindForm = rebindBtn.closest("form");
    expect(rebindForm).not.toBeNull();
    await act(async () => {
      rebindForm!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      rebindForm!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(resetSpy).toHaveBeenCalledTimes(1);

    statusSpy.mockResolvedValue(statusOf({ bound: false, loginTwoFactorEnabled: false }));
    await act(async () => {
      resolveReset();
    });
    expect(await screen.findByText("Previous authenticator removed. Scan a new QR code below to rebind.")).toBeInTheDocument();
    expect(screen.queryByText("Operation failed. Please try again.")).not.toBeInTheDocument();
  });
});
