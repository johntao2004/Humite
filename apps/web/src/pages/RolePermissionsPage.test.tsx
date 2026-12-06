import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultGrants, rolePermissionApi } from "../auth/permissions";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { useI18n } from "../i18n/I18nContext";
import { TestProviders } from "../test/TestProviders";
import { RolePermissionsPage } from "./RolePermissionsPage";

const loginOwner = () => {
  sessionStorage.setItem(
    "humite-demo-session",
    JSON.stringify({ id: "owner", username: "owner", displayName: "站点所有者", role: "OWNER", mustChangePassword: false }),
  );
};

async function expandTreeRow(label: string) {
  const cellText = await screen.findByText(label, { exact: true });
  const row = cellText.closest("tr");
  if (!row) throw new Error(`Missing row for ${label}`);
  const expandButton = row.querySelector<HTMLButtonElement>("button.ant-table-row-expand-icon");
  if (!expandButton) throw new Error(`Missing expand icon for ${label}`);
  if (expandButton.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(expandButton);
  }
  return row;
}

function rowCheckbox(rowLabel: string, checkboxAriaLabel: string) {
  const row = screen.getByText(rowLabel, { exact: true }).closest("tr");
  if (!row) throw new Error(`Missing row for ${rowLabel}`);
  return within(row).getByRole("checkbox", { name: checkboxAriaLabel }) as HTMLInputElement;
}

describe("RolePermissionsPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders unified tree table without selectors, pagination, or disabled checkboxes and saves ADMIN/MEMBER/GUEST grants", async () => {
    loginOwner();
    const saveSpy = vi.spyOn(rolePermissionApi, "save");
    const { container } = render(<TestProviders><RolePermissionsPage /></TestProviders>);

    expect(await screen.findByText("全部藏书", { exact: true })).toBeInTheDocument();
    expect(rowCheckbox("全部藏书", "管理员 · 全部藏书")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(document.querySelector(".ant-pagination")).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "管理员" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "成员" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "访客" })).toBeInTheDocument();

    // Every checkbox across the entire expanded tree table must be enabled (DOM check avoids JSDOM aria-name O(N^2)).
    fireEvent.click(screen.getByRole("button", { name: "展开全部" }));
    const checkboxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checkboxes.length).toBeGreaterThan(100);
    expect(checkboxes.every((checkbox) => !checkbox.disabled)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "收起全部" }));
    await expandTreeRow("藏书楼");
    await expandTreeRow("发现");
    await expandTreeRow("管理设置");
    await expandTreeRow("全部藏书");
    await expandTreeRow("书单");
    await expandTreeRow("合集");
    await expandTreeRow("用户权限");

    // Page row itself must never show indeterminate even when child actions are toggled independently.
    const memberAllBooks = rowCheckbox("全部藏书", "成员 · 全部藏书");
    expect(memberAllBooks).toBeChecked();
    expect(memberAllBooks.indeterminate).toBe(false);

    const memberBooklistsEdit = rowCheckbox("管理书单", "成员 · 书单 · 管理书单");
    expect(memberBooklistsEdit).toBeChecked();
    fireEvent.click(memberBooklistsEdit);
    expect(memberBooklistsEdit).not.toBeChecked();

    const memberCollections = rowCheckbox("合集", "成员 · 合集");
    expect(memberCollections).toBeChecked();
    fireEvent.click(memberCollections);
    expect(memberCollections).not.toBeChecked();
    expect(rowCheckbox("管理合集", "成员 · 合集 · 管理合集")).not.toBeChecked();

    // Grant previously restricted capabilities cleanly across GUEST, MEMBER, and ADMIN.
    const guestArticles = rowCheckbox("文章", "访客 · 文章");
    expect(guestArticles).not.toBeChecked();
    fireEvent.click(guestArticles);
    expect(guestArticles).toBeChecked();

    const memberUpdate = rowCheckbox("更新", "成员 · 全部藏书 · 更新");
    expect(memberUpdate).not.toBeChecked();
    fireEvent.click(memberUpdate);
    expect(memberUpdate).toBeChecked();

    const adminRoles = rowCheckbox("角色权限", "管理员 · 角色权限");
    expect(adminRoles).not.toBeChecked();
    fireEvent.click(adminRoles);
    expect(adminRoles).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "保存权限" }));
    const confirmDialog = await screen.findByRole("dialog");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "保存权限" }));

    await waitFor(() => expect(saveSpy).toHaveBeenCalledOnce());
    const saved = saveSpy.mock.calls[0][0];
    expect(saved.grants.MEMBER).not.toContain("booklists.edit");
    expect(saved.grants.MEMBER).not.toContain("articles.collections.view");
    expect(saved.grants.MEMBER).not.toContain("articles.collections.edit");
    expect(saved.grants.MEMBER).toContain("library.files");
    expect(saved.grants.ADMIN).toContain("roles.manage");
    expect(saved.grants.GUEST).toContain("articles.view");
    expect(saved.grants.OWNER).toEqual(defaultGrants("OWNER"));
    expect(await screen.findByText("角色权限已保存，对后续请求立即生效。")).toBeInTheDocument();
  });

  it("localizes tree table columns, rows, confirmation modal, and preserves drafts across live locale switch", async () => {
    loginOwner();
    const saveSpy = vi.spyOn(rolePermissionApi, "save");
    render(
      <TestProviders locale="en">
        <SiteLanguageMenu />
        <RolePermissionsPage />
      </TestProviders>,
    );

    expect(await screen.findByText("All Books", { exact: true })).toBeInTheDocument();
    expect(rowCheckbox("All Books", "Administrator · All Books")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Page & Action" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Administrator" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Member" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Guest" })).toBeInTheDocument();

    await expandTreeRow("Booklists");
    const memberManageBooklists = rowCheckbox("Manage booklists", "Member · Booklists · Manage booklists");
    expect(memberManageBooklists).toBeChecked();
    fireEvent.click(memberManageBooklists);
    expect(memberManageBooklists).not.toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // Live switch to zh-CN preserves draft & expanded rows.
    fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "简体中文" }));
    expect(await screen.findByText("管理书单", { exact: true })).toBeInTheDocument();
    expect(rowCheckbox("管理书单", "成员 · 书单 · 管理书单")).not.toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存权限" })).toBeEnabled();

    // Switch back to English and save.
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    expect(await screen.findByText("Manage booklists", { exact: true })).toBeInTheDocument();
    expect(rowCheckbox("Manage booklists", "Member · Booklists · Manage booklists")).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Save Permissions" }));
    const confirmDialog = await screen.findByRole("dialog");
    expect(within(confirmDialog).getAllByText("Save role permissions?").length).toBeGreaterThanOrEqual(1);
    expect(within(confirmDialog).getByText("Changes affect all accounts with this role and their signed-in sessions.")).toBeInTheDocument();
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Save Permissions" }));

    await waitFor(() => expect(saveSpy).toHaveBeenCalledOnce());
    expect(saveSpy.mock.calls[0][0].grants.MEMBER).not.toContain("booklists.edit");
    expect(await screen.findByText("Role permissions saved. Changes take effect immediately for subsequent requests.")).toBeInTheDocument();
  });

  it("unmounts cancelled confirmation modal without motion:false and updates open confirmation on live locale switch", async () => {
    loginOwner();
    function LocaleTrigger() {
      const { setLanguage } = useI18n();
      return <button type="button" onClick={() => void setLanguage("en")}>switch-en-live</button>;
    }
    render(
      <TestProviders locale="zh-CN">
        <SiteLanguageMenu />
        <LocaleTrigger />
        <RolePermissionsPage />
      </TestProviders>,
    );

    expect(await screen.findByText("全部藏书", { exact: true })).toBeInTheDocument();
    const checkbox = rowCheckbox("全部藏书", "成员 · 全部藏书");
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "保存权限" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("更改会影响该角色的所有账户和已登录会话。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "switch-en-live" }));

    await waitFor(() => {
      expect(within(dialog).getAllByText("Save role permissions?").length).toBeGreaterThanOrEqual(1);
      expect(within(dialog).getByText("Changes affect all accounts with this role and their signed-in sessions.")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Save Permissions" })).toBeInTheDocument();
      expect(dialog.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(document.body.querySelectorAll(".ant-modal-root")).toHaveLength(0);
      expect(document.body.textContent?.replace(/简体中文/g, "")).not.toMatch(/[\u4e00-\u9fff]/);
    });
  });
});
