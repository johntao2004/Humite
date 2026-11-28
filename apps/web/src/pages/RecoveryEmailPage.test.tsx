import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { TestProviders } from "../test/TestProviders";
import { RecoveryEmailPage } from "./RecoveryEmailPage";

describe("RecoveryEmailPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders unbound state, load error, and submits binding in zh-CN", async () => {
    vi.spyOn(api, "recoveryEmail").mockResolvedValueOnce({ email: "" });
    const bind = vi.spyOn(api, "bindRecoveryEmail").mockResolvedValueOnce();

    render(
      <TestProviders locale="zh-CN">
        <RecoveryEmailPage />
      </TestProviders>,
    );

    expect(screen.getByText("正在读取找回邮箱…")).toBeInTheDocument();
    expect(await screen.findByText("尚未绑定找回邮箱。")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "找回邮箱" }), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText("当前密码"), { target: { value: "Strong-Password1!" } });
    fireEvent.click(screen.getByRole("button", { name: "发送验证" }));

    await waitFor(() => expect(bind).toHaveBeenCalledWith("user@example.com", "Strong-Password1!"));
    expect(await screen.findByText("验证链接已发送，请在 30 分钟内打开邮件并确认绑定。")).toBeInTheDocument();
  });

  it("renders verified email, load error, and failure feedback in en", async () => {
    vi.spyOn(api, "recoveryEmail")
      .mockResolvedValueOnce({ email: "saved@example.com" })
      .mockRejectedValueOnce(new Error("offline"));
    const bind = vi.spyOn(api, "bindRecoveryEmail").mockRejectedValueOnce(new Error("Invalid current password"));

    const first = render(
      <TestProviders locale="en">
        <RecoveryEmailPage />
      </TestProviders>,
    );

    expect(screen.getByRole("region", { name: "Recovery Email" })).toBeInTheDocument();
    expect(screen.getByText("Loading recovery email…")).toBeInTheDocument();
    expect(await screen.findByText("Verified email: saved@example.com")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Recovery Email" }), { target: { value: "next@example.com" } });
    fireEvent.change(screen.getByLabelText("Current Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Send Verification" }));

    await waitFor(() => expect(bind).toHaveBeenCalledWith("next@example.com", "wrong"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid current password");
    first.unmount();

    render(
      <TestProviders locale="en">
        <RecoveryEmailPage />
      </TestProviders>,
    );
    expect(await screen.findByText("Failed to load. Please refresh and try again.")).toBeInTheDocument();
  });
});
