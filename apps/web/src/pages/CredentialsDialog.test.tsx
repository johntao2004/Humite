// 验证用户名为纯文本且复制仅包含只读密码，完成操作关闭弹层。
// Checks plain-text username display, password-only copying and Done dismissal.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { CredentialsDialog } from "./UsersPage";

it("shows the username as text, copies only the read-only password and closes with Done", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    render(<TestProviders><CredentialsDialog value={{ username: "test-member", temporaryPassword: "Test-only-password" }} onClose={onClose} /></TestProviders>);
    expect(screen.getByText("test-member")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "用户名" })).not.toBeInTheDocument();
    const password = screen.getByRole("textbox", { name: "临时密码" });
    expect(password).toHaveAttribute("readonly");
    const copy = screen.getByRole("button", { name: "复制临时密码" });
    expect(password.closest(".bk-field-control")).toContainElement(copy);
    expect(screen.queryByRole("button", { name: "复制登录信息" })).not.toBeInTheDocument();
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Test-only-password"));
    expect(await screen.findByRole("button", { name: "已复制临时密码" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("localizes CredentialsDialog labels and clipboard fallback notice in English", async () => {
  const onClose = vi.fn();
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  try {
    render(
      <TestProviders locale="en">
        <CredentialsDialog value={{ username: "reader-en", temporaryPassword: "Temp-Password-1" }} onClose={onClose} />
      </TestProviders>,
    );
    expect(screen.getByRole("dialog", { name: "Shown Once Only" })).toBeInTheDocument();
    expect(screen.getByText("This temporary password will not be shown again. Share it with the user through a trusted channel.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Temporary Password" })).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: "Copy temporary password" }));
    expect(await screen.findByText("Clipboard copy is unavailable in this browser. Please select and copy the temporary password manually.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
