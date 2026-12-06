// 验证移动用户卡片保留必要操作，去除重复权限说明不应损害可用性。
// Checks usable mobile user cards without redundant permission copy.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { api } from "../api/client";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import type { ManagedUser } from "../domain/types";
import { formatDateTime } from "../i18n/format";
import { TestProviders } from "../test/TestProviders";
import { UsersPage } from "./UsersPage";

describe("UsersPage", () => {
  beforeEach(() => {
    sessionStorage.setItem("humite-demo-session", JSON.stringify({
      id: "user-owner", username: "owner", displayName: "林", role: "OWNER", mustChangePassword: false,
    }));
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("provides a mobile user-card list without the redundant permission notes", async () => {
    render(<TestProviders initialPath="/admin/users"><UsersPage /></TestProviders>);

    expect(await screen.findByRole("region", { name: "移动端用户列表" })).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getAllByText("账户状态")).toHaveLength(3);
    expect(screen.queryByText("共 3 条")).not.toBeInTheDocument();
    const mobileList = screen.getByRole("region", { name: "移动端用户列表" });
    const resetButtons = within(mobileList).getAllByRole("button", { name: "临时密码" });
    const revokeButtons = within(mobileList).getAllByRole("button", { name: "退出全部会话" });
    expect(resetButtons[0].parentElement).toBe(revokeButtons[0].parentElement);
    expect(getComputedStyle(resetButtons[0].parentElement!).flexDirection).toBe("row");
    expect(resetButtons[0]).not.toHaveClass("ant-btn-sm");
    expect(screen.queryByText(/^@/)).not.toBeInTheDocument();
    expect(screen.queryByText("浏览、阅读、书签、划线和私人笔记。")).not.toBeInTheDocument();
    expect(screen.queryByText("再加用户、扫描书库、管理 NAS 文件。")).not.toBeInTheDocument();
    expect(screen.queryByText("立即撤销会话，保留其个人阅读数据。")).not.toBeInTheDocument();
  });

  it("paginates users at 5 items per page by default without total text", async () => {
    vi.spyOn(api, "listUsers").mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => ({
        id: `u-${index + 1}`,
        username: `user${index + 1}`,
        displayName: `用户 ${index + 1}`,
        role: index === 0 ? "OWNER" : "MEMBER",
        status: "ACTIVE",
        mustChangePassword: false,
        preferredLanguage: null,
        createdAt: "2026-10-01T00:00:00Z",
      })),
    );
    render(<TestProviders initialPath="/admin/users"><UsersPage /></TestProviders>);

    const mobileList = await screen.findByRole("region", { name: "移动端用户列表" });
    expect(within(mobileList).getAllByRole("article")).toHaveLength(5);
    expect(within(mobileList).queryByText("用户 6")).not.toBeInTheDocument();
    expect(within(mobileList).queryByText("共 6 条")).not.toBeInTheDocument();
    expect(screen.queryByText(/第 1–/)).not.toBeInTheDocument();

    fireEvent.click(within(mobileList).getByTitle("2"));
    expect(within(mobileList).getAllByRole("article")).toHaveLength(1);
    expect(within(mobileList).getByText("用户 6")).toBeInTheDocument();
  });

  it("localizes desktop table, mobile cards, last-login formatting, and AGENTS invariants in English", async () => {
    vi.spyOn(api, "listUsers").mockResolvedValue([
      {
        id: "user-owner",
        username: "owner-login",
        displayName: "Lin",
        role: "OWNER",
        status: "ACTIVE",
        mustChangePassword: false,
        preferredLanguage: null,
        lastLoginAt: "2026-10-20T08:30:00Z",
        createdAt: "2026-10-01T00:00:00Z",
      },
      {
        id: "user-member",
        username: "member-login",
        displayName: "Alex",
        role: "MEMBER",
        status: "ACTIVE",
        mustChangePassword: true,
        preferredLanguage: null,
        createdAt: "2026-10-02T00:00:00Z",
      },
    ]);

    render(<TestProviders initialPath="/admin/users" locale="en"><UsersPage /></TestProviders>);

    expect(await screen.findByRole("heading", { name: "User Management" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create User" })).toBeInTheDocument();

    const table = await screen.findByRole("table", { name: "Users" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "User",
      "Role",
      "Status",
      "Last Sign-In",
      "Enabled",
      "Account Actions",
    ]);
    expect(within(table).getByText("Lin (You)")).toBeInTheDocument();
    expect(within(table).getByText("Owner")).toBeInTheDocument();
    expect(within(table).getByText("Password change required")).toBeInTheDocument();
    expect(within(table).getByText("Never signed in")).toBeInTheDocument();
    const expectedEnLogin = formatDateTime("2026-10-20T08:30:00Z", "en", { dateStyle: "medium", timeStyle: "short" });
    expect(within(table).getByText(expectedEnLogin)).toBeInTheDocument();

    // Display names only (no login usernames) and Change Role inside Account Actions on a single row.
    expect(table).not.toHaveTextContent("owner-login");
    expect(table).not.toHaveTextContent("member-login");
    const changeRoleButton = within(table).getByRole("button", { name: "Change Role" });
    const tempPasswordButton = within(table).getByRole("button", { name: "Temporary Password" });
    const revokeSessionsButton = within(table).getByRole("button", { name: "Revoke All Sessions" });
    const deleteButton = within(table).getByRole("button", { name: "Delete Alex" });
    expect(changeRoleButton).toBeInTheDocument();
    expect(tempPasswordButton).toBeInTheDocument();
    expect(revokeSessionsButton).toBeInTheDocument();
    expect(deleteButton).toBeInTheDocument();
    const actionsRow = changeRoleButton.parentElement!;
    expect(actionsRow).toBe(tempPasswordButton.parentElement);
    expect(actionsRow).toBe(revokeSessionsButton.parentElement);
    expect(actionsRow).toBe(deleteButton.parentElement);
    expect(getComputedStyle(actionsRow).flexDirection).toBe("row");
    expect(getComputedStyle(actionsRow).flexWrap).toBe("nowrap");

    const mobileList = screen.getByRole("region", { name: "Mobile user list" });
    expect(within(mobileList).getAllByText("Account Status")).toHaveLength(2);
    expect(within(mobileList).queryByText("2 items")).not.toBeInTheDocument();
    expect(mobileList).not.toHaveTextContent("member-login");
  });

  it("validates CreateUserDialog fields explicitly and updates validation messages live on locale switch", async () => {
    vi.spyOn(api, "listUsers").mockResolvedValue([]);
    const createSpy = vi.spyOn(api, "createUser");

    render(
      <TestProviders initialPath="/admin/users" locale="zh-CN">
        <SiteLanguageMenu />
        <UsersPage />
      </TestProviders>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "创建用户" }));
    const dialog = await screen.findByRole("dialog", { name: "创建家庭账户" });

    // Whitespace-only display name triggers client validation without calling API.
    fireEvent.change(within(dialog).getByLabelText(/显示名称/), { target: { value: "   " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "创建账户" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("请填写显示名称。");
    expect(createSpy).not.toHaveBeenCalled();

    // Live locale switch updates the open dialog validation error to English.
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Create Family Account" })).getByRole("alert"))
        .toHaveTextContent("Please enter a display name.");
    });

    // Display name > 120 chars validation.
    const enDialog = screen.getByRole("dialog", { name: "Create Family Account" });
    fireEvent.change(within(enDialog).getByLabelText(/Display Name/), { target: { value: "A".repeat(121) } });
    fireEvent.click(within(enDialog).getByRole("button", { name: "Create Account" }));
    expect(await within(enDialog).findByRole("alert")).toHaveTextContent("Display name cannot exceed 120 characters.");

    // Short username validation.
    fireEvent.change(within(enDialog).getByLabelText(/Display Name/), { target: { value: "Reader" } });
    fireEvent.change(within(enDialog).getByLabelText(/Username/), { target: { value: "ab" } });
    fireEvent.click(within(enDialog).getByRole("button", { name: "Create Account" }));
    expect(await within(enDialog).findByRole("alert")).toHaveTextContent(
      "Username must be 3–80 lowercase letters, digits, dots, underscores, or hyphens.",
    );
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("updates the localized users query cache immediately when UserRoleControl changes a role", async () => {
    const member: ManagedUser = {
      id: "user-member-role-test",
      username: "member-role",
      displayName: "Alex",
      role: "MEMBER",
      status: "ACTIVE",
      mustChangePassword: false,
      preferredLanguage: null,
      createdAt: "2026-10-02T00:00:00Z",
    };
    const owner: ManagedUser = {
      id: "user-owner",
      username: "owner",
      displayName: "Lin",
      role: "OWNER",
      status: "ACTIVE",
      mustChangePassword: false,
      preferredLanguage: null,
      createdAt: "2026-10-01T00:00:00Z",
    };
    vi.spyOn(api, "listUsers").mockResolvedValue([owner, member]);
    const updateRoleSpy = vi.spyOn(api, "updateDemoUserRole").mockReturnValue({
      ...member,
      role: "ADMIN",
    });

    render(<TestProviders initialPath="/admin/users" locale="en"><UsersPage /></TestProviders>);

    const table = await screen.findByRole("table", { name: "Users" });
    expect(within(table).getByText("Member")).toBeInTheDocument();

    fireEvent.click(within(table).getByRole("button", { name: "Change Role" }));
    const dialog = await screen.findByRole("dialog", { name: "Change User Role" });
    fireEvent.mouseDown(within(dialog).getByRole("combobox", { name: "User Role" }));
    fireEvent.click((await screen.findAllByText("Administrator")).at(-1)!);
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm Change" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Change User Role" })).not.toBeInTheDocument();
    });
    expect(updateRoleSpy).toHaveBeenCalledWith("user-member-role-test", "ADMIN");
    expect(within(table).getByText("Administrator")).toBeInTheDocument();
    expect(within(table).queryByText("Member")).not.toBeInTheDocument();
  });

  it("confirms and executes user deletion without exposing usernames and updates dialog copy on error/locale switch", async () => {
    const owner: ManagedUser = {
      id: "user-owner",
      username: "owner-login",
      displayName: "林",
      role: "OWNER",
      status: "ACTIVE",
      mustChangePassword: false,
      preferredLanguage: null,
      createdAt: "2026-10-01T00:00:00Z",
    };
    const member: ManagedUser = {
      id: "user-member-delete-test",
      username: "member-delete-login",
      displayName: "小陈",
      role: "MEMBER",
      status: "ACTIVE",
      mustChangePassword: false,
      preferredLanguage: null,
      createdAt: "2026-10-02T00:00:00Z",
    };
    let currentUsers: ManagedUser[] = [owner, member];
    vi.spyOn(api, "listUsers").mockImplementation(async () => currentUsers);
    const deleteSpy = vi.spyOn(api, "deleteUser")
      .mockRejectedValueOnce(new Error("服务器暂时忙碌"))
      .mockImplementationOnce(async (id) => {
        currentUsers = currentUsers.filter((candidate) => candidate.id !== id);
      });

    render(
      <TestProviders initialPath="/admin/users" locale="zh-CN">
        <SiteLanguageMenu />
        <UsersPage />
      </TestProviders>,
    );

    const table = await screen.findByRole("table", { name: "用户列表" });
    expect(within(table).queryByRole("button", { name: "删除林" })).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole("button", { name: "删除小陈" }));

    const dialog = await screen.findByRole("dialog", { name: "删除用户" });
    expect(dialog).toHaveTextContent("小陈");
    expect(dialog).not.toHaveTextContent("member-delete-login");

    // Failed delete keeps modal open and surfaces error alert
    fireEvent.click(within(dialog).getByRole("button", { name: "确认删除" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("服务器暂时忙碌");

    // Live locale switch translates open confirmation dialog cleanly
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    const enDialog = await screen.findByRole("dialog", { name: "Delete User" });
    fireEvent.click(within(enDialog).getByRole("button", { name: "Delete User" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Delete User" })).not.toBeInTheDocument();
    });
    expect(deleteSpy).toHaveBeenCalledTimes(2);
    expect(deleteSpy).toHaveBeenLastCalledWith("user-member-delete-test");
    expect(within(screen.getByRole("table", { name: "Users" })).queryByText("小陈")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Mobile user list" })).queryByText("小陈")).not.toBeInTheDocument();
    expect(await screen.findByText("小陈 deleted")).toBeInTheDocument();
  });
});
