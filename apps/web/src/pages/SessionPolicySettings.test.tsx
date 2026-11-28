// 覆盖时长输入边界、站点所有者自动保存与管理员只读，客户端输入校验不替代服务端限制。
// Covers duration bounds, owner auto-save and administrator read-only state without replacing server validation.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { TestProviders } from "../test/TestProviders";
import { api } from "../api/client";
import { SessionPolicySettings } from "./SessionPolicySettings";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function identity(role: string) {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id: "manager", username: "manager", role, displayName: "管理者", mustChangePassword: false,
  }));
}

it("validates bounds and auto-saves owner changes on blur without a save button", async () => {
  identity("OWNER");
  vi.spyOn(api, "sessionPolicy").mockResolvedValue({ maxMinutes: 1440 });
  const save = vi.spyOn(api, "saveSessionPolicy").mockResolvedValue({ maxMinutes: 60 });
  render(<TestProviders><SessionPolicySettings /></TestProviders>);

  const field = await screen.findByRole("spinbutton", { name: "最长登录时长（分钟）" });
  expect(field.closest(".bk-settings-card")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /保存/ })).not.toBeInTheDocument();

  fireEvent.change(field, { target: { value: "1" } });
  fireEvent.blur(field);
  expect(await screen.findByRole("alert")).toHaveTextContent("请输入 5–43200 分钟的整数。");
  expect(save).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: "60" } });
  fireEvent.blur(field);
  await waitFor(() => expect(save).toHaveBeenCalledWith(60));
  expect(await screen.findByRole("status")).toHaveTextContent("已自动保存");
});

it("debounces owner changes and saves automatically without blur", async () => {
  identity("OWNER");
  vi.spyOn(api, "sessionPolicy").mockResolvedValue({ maxMinutes: 1440 });
  const save = vi.spyOn(api, "saveSessionPolicy").mockResolvedValue({ maxMinutes: 120 });
  render(<TestProviders><SessionPolicySettings /></TestProviders>);

  const field = await screen.findByRole("spinbutton", { name: "最长登录时长（分钟）" });
  fireEvent.change(field, { target: { value: "120" } });
  expect(save).not.toHaveBeenCalled();
  await waitFor(() => expect(save).toHaveBeenCalledWith(120), { timeout: 1500 });
  expect(await screen.findByRole("status")).toHaveTextContent("已自动保存");
});

it("keeps administrator policy controls read-only", async () => {
  identity("ADMIN");
  vi.spyOn(api, "sessionPolicy").mockResolvedValue({ maxMinutes: 1440 });
  render(<TestProviders><SessionPolicySettings /></TestProviders>);
  expect(await screen.findByRole("spinbutton", { name: "最长登录时长（分钟）" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: /保存/ })).not.toBeInTheDocument();
});

it("updates validation error live when switching locale and auto-saves in English", async () => {
  identity("OWNER");
  vi.spyOn(api, "sessionPolicy").mockResolvedValue({ maxMinutes: 1440 });
  const save = vi.spyOn(api, "saveSessionPolicy").mockResolvedValue({ maxMinutes: 90 });
  render(
    <TestProviders locale="zh-CN">
      <SiteLanguageMenu />
      <SessionPolicySettings />
    </TestProviders>,
  );

  const field = await screen.findByRole("spinbutton", { name: "最长登录时长（分钟）" });
  fireEvent.change(field, { target: { value: "2" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("请输入 5–43200 分钟的整数。");

  fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Session Lifetime" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Max Session Duration (minutes)" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an integer between 5 and 43200 minutes.");
  });

  fireEvent.change(screen.getByRole("spinbutton", { name: "Max Session Duration (minutes)" }), { target: { value: "90" } });
  fireEvent.blur(screen.getByRole("spinbutton", { name: "Max Session Duration (minutes)" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(90));
  expect(await screen.findByRole("status")).toHaveTextContent("Auto-saved");
});