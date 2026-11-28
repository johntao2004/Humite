import { getActiveLocale } from "../i18n/active-locale";
import { translate, type MessageKey } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";

// Settings navigation and permission-page categories share one functional hierarchy.
export const settingsGroups = [
  { key: "catalog", label: "馆藏文件", sections: [
    { hash: "#catalog/library-roots", label: "书库目录", panel: "roots", permissionGroup: "书库目录", ownerOnly: false },
    { hash: "#catalog/operations", label: "文件操作记录", panel: "operations", permissionGroup: "文件任务", ownerOnly: false },
    { hash: "#catalog/recycle-bin", label: "回收站", panel: "recycle", permissionGroup: "回收站", ownerOnly: false },
  ] },
  { key: "users", label: "用户权限", sections: [
    { hash: "#users", label: "用户列表", panel: "users", permissionGroup: "用户管理", ownerOnly: false },
    { hash: "#users/roles", label: "角色权限", panel: "roles", permissionGroup: "角色权限", ownerOnly: true },
  ] },
  { key: "security", label: "登录安全", sections: [
    { hash: "#users/security", label: "安全策略", panel: "security", permissionGroup: "安全设置", ownerOnly: false },
    { hash: "#users/sessions", label: "登录会话", panel: "sessions", permissionGroup: "在线会话", ownerOnly: false },
    { hash: "#users/logins", label: "登录日志", panel: "logins", permissionGroup: "登录日志", ownerOnly: false },
  ] },
  { key: "website", label: "网站阅读", sections: [
    { hash: "#services/personalization", label: "网站设置", panel: "site", permissionGroup: "网站设置", ownerOnly: true },
    { hash: "#services/reader-fonts", label: "阅读字体", panel: "fonts", permissionGroup: "阅读字体", ownerOnly: false },
  ] },
  { key: "services", label: "外部服务", sections: [
    { hash: "#services/ai", label: "AI 服务", panel: "ai", permissionGroup: "AI 服务", ownerOnly: false },
    { hash: "#services/metadata", label: "书目信息来源", panel: "metadata", permissionGroup: "AI 服务", ownerOnly: false },
    { hash: "#services/mail", label: "邮件服务", panel: "mail", permissionGroup: "邮件服务", ownerOnly: true },
  ] },
  { key: "system", label: "系统更新", sections: [
    { hash: "#system/updates", label: "系统更新", panel: "updates", permissionGroup: "系统更新", ownerOnly: false },
    { hash: "#system/about", label: "关于与版权", panel: "about", permissionGroup: null, ownerOnly: false },
  ] },
] as const;

export type SettingsGroupKey = (typeof settingsGroups)[number]["key"];
export type SettingsPanelKey = (typeof settingsGroups)[number]["sections"][number]["panel"];

export interface LocalizedSettingsSection {
  readonly hash: string;
  readonly label: string;
  readonly panel: SettingsPanelKey;
  readonly permissionGroup: string | null;
  readonly ownerOnly: boolean;
}

export interface LocalizedSettingsGroup {
  readonly key: SettingsGroupKey;
  readonly label: string;
  readonly sections: readonly LocalizedSettingsSection[];
}

const groupLabelKeys: Record<SettingsGroupKey, MessageKey> = {
  catalog: "permissions.nodes.settingsCatalogGroup",
  users: "permissions.nodes.settingsUsersGroup",
  security: "permissions.nodes.settingsSecurityGroup",
  website: "permissions.nodes.settingsWebsiteGroup",
  services: "permissions.nodes.settingsServicesGroup",
  system: "permissions.nodes.settingsSystemGroup",
};

const sectionLabelKeys: Record<SettingsPanelKey, MessageKey> = {
  roots: "permissions.nodes.settingsRoots",
  operations: "permissions.nodes.settingsOperations",
  recycle: "permissions.nodes.settingsRecycle",
  users: "permissions.nodes.settingsUsers",
  roles: "permissions.nodes.settingsRoles",
  security: "permissions.nodes.settingsSecurity",
  sessions: "permissions.nodes.settingsSessions",
  logins: "permissions.nodes.settingsLogs",
  site: "permissions.nodes.settingsSite",
  fonts: "permissions.nodes.settingsFonts",
  ai: "permissions.nodes.settingsAi",
  metadata: "permissions.nodes.settingsMetadata",
  mail: "permissions.nodes.settingsMail",
  updates: "permissions.nodes.settingsUpdates",
  about: "permissions.nodes.settingsAbout",
};

export function getSettingsGroups(
  locale: AppLocale = getActiveLocale(),
): readonly LocalizedSettingsGroup[] {
  return settingsGroups.map((group) => ({
    key: group.key,
    label: translate(locale, groupLabelKeys[group.key]),
    sections: group.sections.map((section) => ({
      hash: section.hash,
      label: translate(locale, sectionLabelKeys[section.panel]),
      panel: section.panel,
      permissionGroup: section.permissionGroup,
      ownerOnly: section.ownerOnly,
    })),
  }));
}

// Preserve bookmarked settings and old administration links after regrouping panels.
export function normalizeSettingsHash(hash: string): string {
  const aliases: Record<string, string> = {
    "#library-roots": "#catalog/library-roots",
    "#file-operations": "#catalog/operations",
    "#users/operations": "#catalog/operations",
    "#operations": "#catalog/operations",
    "#recycle-bin": "#catalog/recycle-bin",
    "#personalization": "#services/personalization",
    "#reader-fonts": "#services/reader-fonts",
    "#mail": "#services/mail",
    "#ai": "#services/ai",
    "#sessions": "#users/sessions",
    "#logins": "#users/logins",
    "#security": "#users/security",
    "#users/users": "#users",
    "#updates": "#system/updates",
    "#system": "#system/updates",
    "#about": "#system/about",
  };
  return aliases[hash] ?? hash;
}
