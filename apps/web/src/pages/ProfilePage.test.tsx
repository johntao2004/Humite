// 验证各账户字段独立提交并清除确认密码，避免凭据留在普通资料状态。
// Checks separate account-field submissions and clearing of confirmation passwords.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { ProfilePage } from "./ProfilePage";

const { mockUser, updateProfile, updateLanguagePreference } = vi.hoisted(() => ({
  mockUser: {
    id: "member",
    username: "member",
    displayName: "成员",
    role: "MEMBER" as const,
    mustChangePassword: false,
    preferredLanguage: null as "zh-CN" | "en" | null,
  },
  updateProfile: vi.fn().mockResolvedValue(undefined),
  updateLanguagePreference: vi.fn(),
}));

vi.mock("../auth/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAuth: () => ({
    user: mockUser,
    updateProfile,
    updateLanguagePreference,
  }),
}));
vi.mock("./RecoveryEmailPage", () => ({ RecoveryEmailPage: () => <p>邮箱区域</p> }));
vi.mock("./AccountTwoFactorSection", () => ({ AccountTwoFactorSection: () => <p>两步验证区域</p> }));
vi.mock("./ChangePasswordPage", () => ({ ChangePasswordPage: () => <p>密码区域</p> }));

describe("ProfilePage", () => {
  afterEach(() => {
    mockUser.preferredLanguage = null;
    updateProfile.mockClear();
    updateLanguagePreference.mockReset();
  });

  it("saves account fields separately and clears the confirmation password", async () => {
    render(<TestProviders><ProfilePage /></TestProviders>);
    fireEvent.change(screen.getByLabelText(/^用户名/), { target: { value: "renamed" } });
    fireEvent.change(screen.getByLabelText(/^显示名称/), { target: { value: "新名字" } });
    fireEvent.change(screen.getByLabelText(/^当前密码/), { target: { value: "confirmation" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({
      username: "renamed",
      displayName: "新名字",
      currentPassword: "confirmation",
    }));
    expect(await screen.findByText("账户资料已保存。")).toBeInTheDocument();
    expect(screen.getByLabelText(/^当前密码/)).toHaveValue("");
  });

  it("updates personal language preference without requiring currentPassword and handles errors", async () => {
    updateLanguagePreference.mockResolvedValueOnce({ ...mockUser, preferredLanguage: "en" });
    const { rerender } = render(<TestProviders><ProfilePage /></TestProviders>);

    const select = screen.getByRole("combobox", { name: "界面语言" });
    fireEvent.mouseDown(select);
    fireEvent.click((await screen.findAllByText("English")).at(-1)!);

    await waitFor(() => expect(updateLanguagePreference).toHaveBeenCalledWith("en"));
    expect(updateProfile).not.toHaveBeenCalled();
    expect(await screen.findByText("语言偏好已保存。")).toBeInTheDocument();

    mockUser.preferredLanguage = "en";
    rerender(<TestProviders><ProfilePage /></TestProviders>);
    updateLanguagePreference.mockResolvedValueOnce({ ...mockUser, preferredLanguage: null });
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "界面语言" }));
    fireEvent.click((await screen.findAllByText("自动")).at(-1)!);
    await waitFor(() => expect(updateLanguagePreference).toHaveBeenCalledWith(null));

    updateLanguagePreference.mockRejectedValueOnce(new Error("保存语言失败"));
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "界面语言" }));
    fireEvent.click((await screen.findAllByText("简体中文")).at(-1)!);
    expect(await screen.findByText("保存语言失败")).toBeInTheDocument();
  });

  it("renders ProfilePage in English when locale is en", () => {
    render(<TestProviders locale="en"><ProfilePage /></TestProviders>);
    expect(screen.getByRole("heading", { name: "Profile" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Language Preference" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Interface Language" })).toBeInTheDocument();
  });
});
