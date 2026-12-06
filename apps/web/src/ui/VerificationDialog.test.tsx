import { useState } from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { OneTimeCodeInput, RecoveryCodeInput, VerificationDialog } from "./VerificationDialog";
import { TestProviders } from "../test/TestProviders";
import { ConfigProvider } from "./antd";

it("distributes a pasted code over six cells and completes only when all digits are present", async () => {
  const complete = vi.fn();
  function Fixture() { const [value, setValue] = useState(""); return <OneTimeCodeInput value={value} onInput={setValue} onComplete={complete} />; }
  render(<TestProviders><Fixture /></TestProviders>);
  const inputs = within(screen.getByRole("group", { name: "6 位动态验证码" })).getAllByRole("textbox");
  expect(inputs).toHaveLength(6); expect(inputs[0]).toHaveFocus();
  fireEvent.input(inputs[0], { target: { value: "12abc" } });
  expect(complete).not.toHaveBeenCalled();
  fireEvent.input(inputs[0], { target: { value: "123456" } });
  await waitFor(() => expect(complete).toHaveBeenCalledWith("123456"));
  expect(inputs.map(input => (input as HTMLInputElement).value)).toEqual(["1", "2", "3", "4", "5", "6"]);
  await waitFor(() => expect(inputs[5]).toHaveFocus());
});

it("supports keyboard navigation and clears the controlled digits for retry", async () => {
  const onInput = vi.fn(); const { rerender } = render(<TestProviders><OneTimeCodeInput value="123456" onInput={onInput} /></TestProviders>);
  const inputs = within(screen.getByRole("group", { name: "6 位动态验证码" })).getAllByRole("textbox");
  inputs[5].focus(); fireEvent.keyDown(inputs[5], { key: "ArrowLeft" }); expect(inputs[4]).toHaveFocus();
  rerender(<TestProviders><OneTimeCodeInput value="" onInput={onInput} invalid /></TestProviders>);
  await waitFor(() => expect(inputs.every(input => !(input as HTMLInputElement).value)).toBe(true)); expect(inputs[0]).toHaveFocus();
});

it("uses an accessible modal with a cancel action", async () => {
  const cancel = vi.fn();
  render(<TestProviders><ConfigProvider theme={{ token: { motion: false } }}><VerificationDialog title="验证身份" description="请输入身份验证器中的动态验证码" error="验证码已过期" onCancel={cancel}><span>验证内容</span></VerificationDialog></ConfigProvider></TestProviders>);
  await waitFor(() => expect(screen.getByRole("dialog", { name: "验证身份" })).toBeVisible()); expect(screen.getByRole("alert")).toHaveTextContent("验证码已过期");
  fireEvent.click(screen.getByRole("button", { name: /Close|关闭/ })); expect(cancel).toHaveBeenCalledOnce();
});

it("formats a pasted or typed recovery code into 8-8-8-8 groups, submits on Enter, handles backspace across hyphens, and clears for retry", async () => {
  const onInput = vi.fn();
  const onSubmit = vi.fn();
  function Fixture() {
    const [value, setValue] = useState("");
    return (
      <form onSubmit={event => { event.preventDefault(); onSubmit(); }}>
        <RecoveryCodeInput value={value} onInput={next => { onInput(next); setValue(next); }} />
        <button type="button" onClick={() => setValue("")}>重试</button>
      </form>
    );
  }
  render(<TestProviders><Fixture /></TestProviders>);
  const input = screen.getByRole("textbox", { name: "32 位备用验证码" }) as HTMLTextAreaElement;
  expect(input).toHaveFocus();

  fireEvent.change(input, { target: { value: "0123456789ab" } });
  expect(onInput).toHaveBeenLastCalledWith("0123456789AB");
  expect(input).toHaveValue("01234567-89AB");
  expect(screen.queryByText(/\/\s*32/)).not.toBeInTheDocument();

  input.setSelectionRange(9, 9);
  fireEvent.keyDown(input, { key: "Backspace" });
  expect(onInput).toHaveBeenLastCalledWith("012345689AB");
  expect(input).toHaveValue("01234568-9AB");

  fireEvent.paste(input, { clipboardData: { getData: () => "01234567-89abcdef-01234567-89abcdef" } });
  await waitFor(() => expect(onInput).toHaveBeenLastCalledWith("0123456789ABCDEF0123456789ABCDEF"));
  expect(input).toHaveValue("01234567-89ABCDEF-01234567-89ABCDEF");
  expect(screen.queryByText(/\/\s*32/)).not.toBeInTheDocument();

  fireEvent.keyDown(input, { key: "Enter" });
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(input.value).not.toContain("\n");

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(input).toHaveValue(""));
  expect(input).toHaveFocus();
});

it("renders English accessible labels for OTP and recovery code inputs when locale is en", () => {
  const onInput = vi.fn();
  render(
    <TestProviders locale="en">
      <OneTimeCodeInput value="" onInput={onInput} />
      <RecoveryCodeInput value="" onInput={onInput} />
    </TestProviders>,
  );
  expect(screen.getByRole("group", { name: "6-digit verification code" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "32-character backup code" })).toBeInTheDocument();
});

it("skips initial auto-focus when autoFocus is false", () => {
  const onInput = vi.fn();
  render(
    <TestProviders>
      <OneTimeCodeInput value="" onInput={onInput} autoFocus={false} />
      <RecoveryCodeInput value="" onInput={onInput} autoFocus={false} />
    </TestProviders>,
  );
  const otpGroup = screen.getByRole("group", { name: "6 位动态验证码" });
  const recoveryInput = screen.getByRole("textbox", { name: "32 位备用验证码" });
  expect(otpGroup.contains(document.activeElement)).toBe(false);
  expect(document.activeElement).not.toBe(recoveryInput);
});
