import { describe, expect, it } from "vitest";
import { getSettingsGroups, normalizeSettingsHash, settingsGroups } from "./settings-navigation";

describe("settings-navigation", () => {
  it("keeps static Chinese settingsGroups and canonical permissionGroup keys intact", () => {
    expect(settingsGroups.map((group) => group.label)).toEqual([
      "馆藏文件",
      "用户权限",
      "登录安全",
      "网站阅读",
      "外部服务",
      "系统更新",
    ]);
    expect(normalizeSettingsHash("#mail")).toBe("#services/mail");
    expect(normalizeSettingsHash("#updates")).toBe("#system/updates");
    expect(normalizeSettingsHash("#system")).toBe("#system/updates");
    expect(normalizeSettingsHash("#about")).toBe("#system/about");
  });

  it("localizes group and section labels for zh-CN and en while keeping permissionGroup canonical", () => {
    const zh = getSettingsGroups("zh-CN");
    const en = getSettingsGroups("en");

    expect(zh).toEqual(settingsGroups);
    expect(en.map((group) => group.label)).toEqual([
      "Catalog & Files",
      "Users & Permissions",
      "Sign-in & Security",
      "Website & Reading",
      "External Services",
      "System & Updates",
    ]);

    expect(en.flatMap((group) => group.sections.map((section) => section.label))).toEqual([
      "Library Roots",
      "File Operations",
      "Recycle Bin",
      "Users",
      "Role Permissions",
      "Security Policy",
      "Active Sessions",
      "Login Logs",
      "Site Settings",
      "Reader Fonts",
      "AI Services",
      "Metadata Sources",
      "Mail Service",
      "System Updates",
      "About & Copyright",
    ]);

    expect(en.flatMap((group) => group.sections.map((section) => section.permissionGroup))).toEqual(
      settingsGroups.flatMap((group) => group.sections.map((section) => section.permissionGroup)),
    );
  });
});
