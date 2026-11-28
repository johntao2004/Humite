// 验证 SMTP 自动保存、保留密钥及恢复链接确认，密码不一致时不得发送重置请求。
// Checks SMTP auto-save/secret preservation and recovery-link confirmation, with no reset request on mismatched passwords.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api, ApiRequestError } from "../api/client";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { TestProviders } from "../test/TestProviders";
import { MailSettingsPage } from "./MailSettingsPage";
import { RecoveryPage } from "./RecoveryPage";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("auto-saves SMTP before enabling test delivery and preserves a saved secret", async () => {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id: "owner", username: "owner", displayName: "站点所有者", role: "OWNER", mustChangePassword: false,
  }));
  const settings = {
    enabled: true,
    host: "smtp.example.com",
    port: 587,
    security: "STARTTLS",
    username: "library",
    password: "",
    sender: "library@example.com",
    publicUrl: "https://books.example.com",
    passwordConfigured: true,
  };
  vi.spyOn(api, "mailSettings").mockResolvedValue(settings);
  const save = vi.spyOn(api, "saveMailSettings").mockResolvedValue({ ...settings, host: "smtp2.example.com" });
  const send = vi.spyOn(api, "testMail").mockResolvedValue();
  render(<TestProviders><MailSettingsPage /></TestProviders>);

  const hostInput = await screen.findByLabelText("SMTP 主机");
  expect(hostInput.closest(".bk-settings-stack")).not.toBeNull();
  expect(hostInput.closest(".bk-settings-card")).not.toBeNull();
  expect(hostInput.closest(".bk-settings-field-grid")).not.toBeNull();
  expect(screen.getByRole("switch", { name: "启用邮件服务" }).closest(".bk-settings-toggle-row")).not.toBeNull();
  expect(screen.getByRole("combobox", { name: "连接加密" }).closest(".bk-settings-field-grid")).not.toBeNull();
  expect(screen.getByLabelText("SMTP 密码或授权码").closest(".bk-settings-field-full")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /^保存$/ })).not.toBeInTheDocument();

  fireEvent.change(hostInput, { target: { value: "smtp2.example.com" } });
  expect(screen.getByRole("button", { name: "发送测试" })).toBeDisabled();

  fireEvent.blur(hostInput);
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ host: "smtp2.example.com", password: "" })));
  expect(await screen.findByRole("status")).toHaveTextContent("已自动保存");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送测试" })).toBeEnabled());

  fireEvent.change(screen.getByLabelText("测试收件邮箱"), { target: { value: "qa@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "发送测试" }));
  await waitFor(() => expect(send).toHaveBeenCalledWith("qa@example.com"));
});

it("blocks auto-save when required mail fields are invalid", async () => {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id: "owner", username: "owner", displayName: "站点所有者", role: "OWNER", mustChangePassword: false,
  }));
  const settings = {
    enabled: true,
    host: "smtp.example.com",
    port: 587,
    security: "STARTTLS",
    username: "library",
    password: "",
    sender: "library@example.com",
    publicUrl: "https://books.example.com",
    passwordConfigured: true,
  };
  vi.spyOn(api, "mailSettings").mockResolvedValue(settings);
  const save = vi.spyOn(api, "saveMailSettings").mockResolvedValue(settings);
  render(<TestProviders><MailSettingsPage /></TestProviders>);

  const hostInput = await screen.findByLabelText("SMTP 主机");
  fireEvent.change(hostInput, { target: { value: "" } });
  fireEvent.blur(hostInput);
  expect(await screen.findByRole("alert")).toHaveTextContent("请检查 SMTP 主机");
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "发送测试" })).toBeDisabled();
});

it("does not consume verification links before explicit confirmation", async () => {
  const verify = vi.spyOn(api, "verifyRecoveryEmail").mockResolvedValue();
  const token = "a".repeat(43);
  render(<TestProviders initialPath={`/recover#bind=${token}`}><RecoveryPage /></TestProviders>);
  expect(verify).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认绑定邮箱" }));
  await waitFor(() => expect(verify).toHaveBeenCalledWith(token));
});

it("refuses mismatched passwords without sending a reset request", async () => {
  const reset = vi.spyOn(api, "resetPassword").mockResolvedValue();
  render(<TestProviders initialPath={`/recover#reset=${"a".repeat(43)}`}><RecoveryPage /></TestProviders>);
  fireEvent.change(screen.getByLabelText("新密码"), { target: { value: "A-valid-password-1" } });
  fireEvent.change(screen.getByLabelText("确认新密码"), { target: { value: "A-valid-password-2" } });
  fireEvent.click(screen.getByRole("button", { name: "重置密码" }));
  expect(reset).not.toHaveBeenCalled();
});

it("localizes password reset request, recovery-email verification, and token/mismatch alerts in English", async () => {
  const request = vi.spyOn(api, "requestPasswordReset").mockResolvedValue();
  const requestView = render(<TestProviders initialPath="/forgot-password" locale="en"><RecoveryPage /></TestProviders>);
  expect(screen.getByRole("heading", { name: "Forgot Password" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Recovery Email"), { target: { value: "reader@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send Reset Link" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("reader@example.com"));
  expect(
    await screen.findByText("If this email is bound to an active account, you will receive a password reset email. Please check your inbox and spam folder."),
  ).toBeInTheDocument();
  requestView.unmount();

  const incompleteView = render(<TestProviders initialPath="/recover#reset=" locale="en"><RecoveryPage /></TestProviders>);
  expect(screen.getByRole("heading", { name: "Reset Password" })).toBeInTheDocument();
  expect(screen.getByText("This link is incomplete. Please request a new one.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Request a new reset link" })).toHaveAttribute("href", "/forgot-password");
  incompleteView.unmount();

  const verify = vi.spyOn(api, "verifyRecoveryEmail").mockResolvedValue();
  render(<TestProviders initialPath={`/recover#bind=${"b".repeat(43)}`} locale="en"><RecoveryPage /></TestProviders>);
  expect(screen.getByRole("heading", { name: "Verify Recovery Email" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Recovery Email" }));
  await waitFor(() => expect(verify).toHaveBeenCalledWith("b".repeat(43)));
  expect(await screen.findByText("Recovery email verified.")).toBeInTheDocument();
});

it("updates RecoveryPage validation and fallback errors live when switching SiteLanguageMenu", async () => {
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 12,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });
  vi.spyOn(api, "resetPassword").mockRejectedValueOnce("non-error-failure");

  render(<TestProviders initialPath={`/recover#reset=${"a".repeat(43)}`} locale="zh-CN"><RecoveryPage /></TestProviders>);
  await screen.findByText("长度为 12–64 个字符");

  fireEvent.change(screen.getByLabelText("新密码"), { target: { value: "A-valid-password-1" } });
  fireEvent.change(screen.getByLabelText("确认新密码"), { target: { value: "A-valid-password-2" } });
  fireEvent.click(screen.getByRole("button", { name: "重置密码" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("两次输入的新密码不一致。");

  fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
  await waitFor(() => {
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The two new passwords do not match.");
    expect(alert.textContent).not.toMatch(/[\u3400-\u9FFF]/);
  });

  fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "简体中文" }));
  fireEvent.change(await screen.findByLabelText("新密码"), { target: { value: "short" } });
  fireEvent.change(screen.getByLabelText("确认新密码"), { target: { value: "short" } });
  fireEvent.click(screen.getByRole("button", { name: "重置密码" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("请满足下方密码要求后重试。");

  fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
  await waitFor(() => {
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Please meet the password requirements below and try again.");
    expect(alert.textContent).not.toMatch(/[\u3400-\u9FFF]/);
  });

  fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "简体中文" }));
  fireEvent.change(await screen.findByLabelText("新密码"), { target: { value: "A-valid-password-1" } });
  fireEvent.change(screen.getByLabelText("确认新密码"), { target: { value: "A-valid-password-1" } });
  fireEvent.click(screen.getByRole("button", { name: "重置密码" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("操作失败");

  fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
  await waitFor(() => {
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Operation failed");
    expect(alert.textContent).not.toMatch(/[\u3400-\u9FFF]/);
  });
});

it("localizes MailSettingsPage and updates validation and test-mail feedback live on locale switch", async () => {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id: "owner", username: "owner", displayName: "Owner", role: "OWNER", mustChangePassword: false,
  }));
  const settings = {
    enabled: true,
    host: "smtp.example.com",
    port: 587,
    security: "STARTTLS",
    username: "library",
    password: "",
    sender: "library@example.com",
    publicUrl: "https://books.example.com",
    passwordConfigured: true,
  };
  vi.spyOn(api, "mailSettings").mockResolvedValue(settings);
  vi.spyOn(api, "saveMailSettings").mockResolvedValue(settings);
  vi.spyOn(api, "testMail").mockResolvedValueOnce(undefined).mockRejectedValueOnce("non-error");

  render(
    <TestProviders locale="zh-CN">
      <SiteLanguageMenu />
      <MailSettingsPage />
    </TestProviders>,
  );

  const urlInput = await screen.findByLabelText(/Humite 站点地址/);
  fireEvent.change(urlInput, { target: { value: "http://remote.example.com" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("站点地址需要 HTTPS；本机测试可使用 http://127.0.0.1:4173。");

  // Switch live to English: validation updates synchronously with http://127.0.0.1:4173 preserved.
  fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "SMTP Configuration" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Send Test Email" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Site URL requires HTTPS; http://127.0.0.1:4173 may be used for local testing.");
  });

  // Restore valid URL, save, and test live translation of testSent / testFailed.
  fireEvent.change(screen.getByLabelText(/Humite Site URL/), { target: { value: "https://books.example.com" } });
  fireEvent.blur(screen.getByLabelText(/Humite Site URL/));
  await waitFor(() => expect(screen.getByRole("button", { name: "Send Test" })).toBeEnabled());

  fireEvent.change(screen.getByLabelText(/Test Recipient Email/), { target: { value: "qa@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send Test" }));
  expect(await screen.findByText("Test email queued. Please check your inbox and spam folder.")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Send Test" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Failed to send.");

  fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "简体中文" }));
  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveTextContent("发送失败");
  });
});

it("auto-switches to 2FA password reset when mail is disabled and submits OTP reset", async () => {
  vi.spyOn(api, "recoveryOptions").mockResolvedValue({ mailEnabled: false, twoFactorConfigured: true });
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });
  const resetTwoFactor = vi.spyOn(api, "resetPasswordWithTwoFactor").mockResolvedValue();

  render(<TestProviders initialPath="/forgot-password" locale="zh-CN"><RecoveryPage /></TestProviders>);

  expect(await screen.findByRole("button", { name: "当前未启用邮件服务，请使用已绑定的 2FA 身份验证器或备用验证码重置密码。" })).toBeInTheDocument();
  expect(screen.queryByText("当前未启用邮件服务，请使用已绑定的 2FA 身份验证器或备用验证码重置密码。")).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "找回邮箱重置" })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/^用户名/), { target: { value: "member" } });
  const otpGroup = screen.getByRole("group", { name: "6 位动态验证码" });
  fireEvent.input(within(otpGroup).getAllByRole("textbox")[0], { target: { value: "123456" } });
  expect(resetTwoFactor).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^新密码/), { target: { value: "new-river-07" } });
  fireEvent.change(screen.getByLabelText(/^确认新密码/), { target: { value: "new-river-07" } });
  fireEvent.click(screen.getByRole("button", { name: "重置密码" }));

  await waitFor(() => expect(resetTwoFactor).toHaveBeenCalledWith({
    username: "member",
    code: "123456",
    recovery: false,
    newPassword: "new-river-07",
  }));
  expect(await screen.findByText("密码已重置，请使用新密码重新登录。")).toBeInTheDocument();
});

it("keeps email tab default when mail is enabled and supports switching to 2FA recovery code reset", async () => {
  vi.spyOn(api, "recoveryOptions").mockResolvedValue({ mailEnabled: true, twoFactorConfigured: true });
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });
  const resetTwoFactor = vi.spyOn(api, "resetPasswordWithTwoFactor")
    .mockRejectedValueOnce(new ApiRequestError("尝试过于频繁。", 429, "TWO_FACTOR_RATE_LIMITED"))
    .mockResolvedValueOnce();

  render(<TestProviders initialPath="/forgot-password" locale="en"><RecoveryPage /></TestProviders>);

  expect(screen.getByRole("button", { name: "Send Reset Link" })).toBeInTheDocument();
  const twoFactorTab = await screen.findByRole("tab", { name: "2FA Reset" });
  fireEvent.click(twoFactorTab);

  expect(await screen.findByText(/If you have not bound a recovery email/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use Backup Code Instead" }));

  fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: "member" } });
  const recoveryInput = screen.getByRole("textbox", { name: "32-character backup code" });
  fireEvent.paste(recoveryInput, {
    clipboardData: { getData: () => "01234567-89abcdef-01234567-89abcdef" },
  });
  fireEvent.change(screen.getByLabelText(/^New Password/), { target: { value: "NewStrongPass1" } });
  fireEvent.change(screen.getByLabelText(/^Confirm New Password/), { target: { value: "NewStrongPass1" } });
  fireEvent.click(screen.getByRole("button", { name: "Reset Password" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("尝试过于频繁。");

  const recoveryInputAfterError = screen.getByRole("textbox", { name: "32-character backup code" });
  fireEvent.paste(recoveryInputAfterError, {
    clipboardData: { getData: () => "fedcba98-76543210-fedcba98-76543210" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Reset Password" }));

  await waitFor(() => expect(resetTwoFactor).toHaveBeenLastCalledWith({
    username: "member",
    code: "FEDCBA9876543210FEDCBA9876543210",
    recovery: true,
    newPassword: "NewStrongPass1",
  }));
  expect(await screen.findByText("Password reset. Please sign in with your new password.")).toBeInTheDocument();
});

it("shows warning and disables submit when 2FA is not configured, and updates validation errors live on locale switch", async () => {
  vi.spyOn(api, "recoveryOptions")
    .mockResolvedValueOnce({ mailEnabled: false, twoFactorConfigured: false })
    .mockResolvedValueOnce({ mailEnabled: false, twoFactorConfigured: true });
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 10,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });

  const first = render(<TestProviders initialPath="/forgot-password" locale="zh-CN"><RecoveryPage /></TestProviders>);
  expect(await screen.findByText("身份验证器服务尚未配置，暂不支持通过 2FA 重置密码，请联系站点所有者。")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "重置密码" })).not.toBeInTheDocument();
  first.unmount();

  render(<TestProviders initialPath="/forgot-password" locale="zh-CN"><RecoveryPage /></TestProviders>);
  expect(await screen.findByRole("button", { name: "当前未启用邮件服务，请使用已绑定的 2FA 身份验证器或备用验证码重置密码。" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "重置密码" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("请输入用户名。");

  fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveTextContent("Please enter your username.");
  });
});

it("guards against double-submitting 2FA password reset while in flight and avoids dual success/error alerts", async () => {
  vi.spyOn(api, "recoveryOptions").mockResolvedValue({ mailEnabled: false, twoFactorConfigured: true });
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });
  let resolveReset!: () => void;
  const resetTwoFactor = vi.spyOn(api, "resetPasswordWithTwoFactor").mockImplementation(
    () => new Promise<void>((resolve) => {
      resolveReset = resolve;
    }),
  );

  render(<TestProviders initialPath="/forgot-password" locale="zh-CN"><RecoveryPage /></TestProviders>);

  expect(await screen.findByRole("button", { name: "当前未启用邮件服务，请使用已绑定的 2FA 身份验证器或备用验证码重置密码。" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^用户名/), { target: { value: "member" } });
  const otpGroup = screen.getByRole("group", { name: "6 位动态验证码" });
  fireEvent.input(within(otpGroup).getAllByRole("textbox")[0], { target: { value: "123456" } });
  fireEvent.change(screen.getByLabelText(/^新密码/), { target: { value: "new-river-07" } });
  fireEvent.change(screen.getByLabelText(/^确认新密码/), { target: { value: "new-river-07" } });

  const submitButton = screen.getByRole("button", { name: "重置密码" });
  const form = submitButton.closest("form");
  expect(form).not.toBeNull();
  fireEvent.submit(form!);
  fireEvent.submit(form!);

  expect(resetTwoFactor).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "正在处理…" })).toBeDisabled();

  resolveReset();
  expect(await screen.findByText("密码已重置，请使用新密码重新登录。")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not steal focus onto OTP or recovery cells past Username on RecoveryPage 2FA form mount", async () => {
  vi.spyOn(api, "recoveryOptions").mockResolvedValue({ mailEnabled: false, twoFactorConfigured: true });
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });

  render(<TestProviders initialPath="/forgot-password" locale="zh-CN"><RecoveryPage /></TestProviders>);

  const otpGroup = await screen.findByRole("group", { name: "6 位动态验证码" });
  const otpCells = within(otpGroup).getAllByRole("textbox");
  expect(otpCells).toHaveLength(6);
  expect(otpGroup.contains(document.activeElement)).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "改用备用验证码" }));
  const recoveryInput = screen.getByRole("textbox", { name: "32 位备用验证码" });
  expect(document.activeElement).not.toBe(recoveryInput);
});

it("disables tab switching while 2FA password reset is busy and preserves the submitted completion banner", async () => {
  vi.spyOn(api, "recoveryOptions").mockResolvedValue({ mailEnabled: true, twoFactorConfigured: true });
  vi.spyOn(api, "passwordPolicy").mockResolvedValue({
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });
  let resolveReset!: () => void;
  const resetTwoFactor = vi.spyOn(api, "resetPasswordWithTwoFactor").mockImplementation(
    () => new Promise<void>((resolve) => {
      resolveReset = resolve;
    }),
  );

  render(<TestProviders initialPath="/forgot-password" locale="en"><RecoveryPage /></TestProviders>);

  const twoFactorTab = await screen.findByRole("tab", { name: "2FA Reset" });
  fireEvent.click(twoFactorTab);

  fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: "member" } });
  const otpGroup = screen.getByRole("group", { name: "6-digit verification code" });
  fireEvent.input(within(otpGroup).getAllByRole("textbox")[0], { target: { value: "123456" } });
  fireEvent.change(screen.getByLabelText(/^New Password/), { target: { value: "NewStrongPass1" } });
  fireEvent.change(screen.getByLabelText(/^Confirm New Password/), { target: { value: "NewStrongPass1" } });

  fireEvent.click(screen.getByRole("button", { name: "Reset Password" }));
  expect(resetTwoFactor).toHaveBeenCalledTimes(1);

  const emailTab = screen.getByRole("tab", { name: "Email Reset" });
  expect(emailTab).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(emailTab);

  resolveReset();
  expect(await screen.findByText("Password reset. Please sign in with your new password.")).toBeInTheDocument();
  expect(screen.queryByText(/you will receive a password reset email/i)).not.toBeInTheDocument();
});