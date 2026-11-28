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

describe("RolePermissionsPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("exposes 书单 and 合集 under 发现 in the permission tree and saves updated grants", async () => {
    loginOwner();
    const saveSpy = vi.spyOn(rolePermissionApi, "save");
    render(<TestProviders><RolePermissionsPage /></TestProviders>);

    expect(await screen.findByRole("checkbox", { name: "管理员 · 页面访问" })).toBeInTheDocument();

    const selector = screen.getByRole("combobox", { name: "选择权限页面" });
    fireEvent.mouseDown(selector);
    expect(await screen.findByText("发现", { exact: true })).toBeInTheDocument();
    fireEvent.click(await screen.findByText("书单", { exact: true }));

    expect(screen.getByRole("heading", { name: "书单" })).toBeInTheDocument();
    const memberBooklistsEdit = screen.getByRole("checkbox", { name: "成员 · 管理书单" });
    expect(memberBooklistsEdit).toBeChecked();
    fireEvent.click(memberBooklistsEdit);
    expect(memberBooklistsEdit).not.toBeChecked();

    fireEvent.mouseDown(selector);
    fireEvent.change(selector, { target: { value: "合集" } });
    fireEvent.click(await screen.findByText("合集", { exact: true }));
    expect(screen.getByRole("heading", { name: "合集" })).toBeInTheDocument();
    const memberCollectionView = screen.getByRole("checkbox", { name: "成员 · 页面访问" });
    expect(memberCollectionView).toBeChecked();
    fireEvent.click(memberCollectionView);
    expect(memberCollectionView).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "成员 · 管理合集" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "保存权限" }));
    const confirmDialog = await screen.findByRole("dialog");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "保存权限" }));

    await waitFor(() => expect(saveSpy).toHaveBeenCalledOnce());
    const saved = saveSpy.mock.calls[0][0];
    expect(saved.grants.MEMBER).not.toContain("booklists.edit");
    expect(saved.grants.MEMBER).not.toContain("articles.collections.view");
    expect(saved.grants.MEMBER).not.toContain("articles.collections.edit");
    expect(saved.grants.OWNER).toEqual(defaultGrants("OWNER"));
    expect(await screen.findByText("角色权限已保存，对后续请求立即生效。")).toBeInTheDocument();
  });

  it("localizes permission tree, matrix columns, confirmation modal, and preserves drafts across live locale switch", async () => {
    loginOwner();
    const saveSpy = vi.spyOn(rolePermissionApi, "save");
    render(
      <TestProviders locale="en">
        <SiteLanguageMenu />
        <RolePermissionsPage />
      </TestProviders>,
    );

    expect(await screen.findByRole("checkbox", { name: "Administrator · Page access" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Page & Action" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Administrator" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Member" })).toBeInTheDocument();

    const selector = screen.getByRole("combobox", { name: "Select permission page" });
    fireEvent.mouseDown(selector);
    expect(await screen.findByText("Discover", { exact: true })).toBeInTheDocument();
    fireEvent.click(await screen.findByText("Booklists", { exact: true }));

    expect(screen.getByRole("heading", { name: "Booklists" })).toBeInTheDocument();
    const memberManageBooklists = screen.getByRole("checkbox", { name: "Member · Manage booklists" });
    expect(memberManageBooklists).toBeChecked();
    fireEvent.click(memberManageBooklists);
    expect(memberManageBooklists).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("1 pending permission changes; edits are preserved when switching pages.");

    // Live switch to zh-CN preserves draft changes!
    fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "简体中文" }));
    expect(await screen.findByRole("heading", { name: "书单" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "成员 · 管理书单" })).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("共 1 项权限待保存，切换页面会保留更改。");

    // Switch back to English and save.
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));
    expect(await screen.findByRole("heading", { name: "Booklists" })).toBeInTheDocument();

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

    const checkbox = await screen.findByRole("checkbox", { name: "成员 · 页面访问" });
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
