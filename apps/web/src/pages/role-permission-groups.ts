import { permissionCatalog, permissionGroupKey, routePermission, type PermissionGroupKey } from "../auth/permissions";
import { getSettingsGroups } from "./settings-navigation";
import { translate } from "../i18n/messages";
import type { MessageKey } from "../i18n/messages";
import { DEFAULT_LOCALE, type AppLocale } from "../i18n/types";

export interface RolePermissionRouteNode {
  title: string;
  value: string;
  groupKey?: string;
  permissionGroup?: string;
  route?: string;
  children?: RolePermissionRouteNode[];
}

type TranslateFn = (key: MessageKey) => string;

const routeNode = (
  title: string,
  route: string,
  groupKey: PermissionGroupKey,
  permissionGroup: string,
): RolePermissionRouteNode => ({
  title,
  route,
  groupKey,
  permissionGroup,
  value: `route:${route}`,
});

const routeBranch = (
  title: string,
  route: string,
  groupKey: PermissionGroupKey,
  permissionGroup: string,
  children: RolePermissionRouteNode[],
): RolePermissionRouteNode => ({
  ...routeNode(title, route, groupKey, permissionGroup),
  children,
});

const extraGroupTitleKeyByKey: Record<string, MessageKey> = {
  settingsUpdates: "permissions.nodes.settingsUpdates",
  settingsMetadata: "permissions.nodes.settingsMetadata",
};

function resolveRouteCode(route?: string): string | undefined {
  if (!route) return undefined;
  const isSettings = route.startsWith("/settings#");
  return routePermission(
    isSettings ? "/settings" : route,
    isSettings ? route.slice("/settings".length) : "",
  );
}

function resolveSettingsSectionGroupKey(hash: string): string {
  const code = routePermission("/settings", hash);
  const matched = code ? permissionCatalog.find((permission) => permission.code === code) : undefined;
  return matched ? permissionGroupKey(matched) : hash;
}

function buildNavigationGroups(locale: AppLocale): RolePermissionRouteNode[] {
  const t: TranslateFn = (key) => translate(locale, key);
  return [
    {
      title: t("permissions.nodes.libraryGroup"),
      value: "nav:library",
      children: [
        routeNode(t("permissions.nodes.allBooks"), "/library", "library", "藏书楼"),
        routeNode(t("permissions.nodes.libraryOverview"), "/library/overview", "library", "藏书楼"),
        routeBranch(t("permissions.nodes.bookDetail"), "/library/books/:bookId", "library", "藏书楼", [
          routeNode(t("permissions.nodes.reader"), "/reader/:bookId", "reader", "阅读器"),
        ]),
        routeNode(t("permissions.nodes.knowledgeGraph"), "/knowledge-graph", "knowledge", "知识图谱"),
        routeNode(t("permissions.nodes.virtualLibrary"), "/virtual-library", "virtualLibrary", "3D 书库"),
      ],
    },
    {
      title: t("permissions.nodes.discoverGroup"),
      value: "nav:discover",
      children: [
        routeBranch(t("permissions.nodes.booklists"), "/booklists", "booklists", "书单", [
          routeNode(t("permissions.nodes.booklistDetail"), "/booklists/:booklistId", "booklists", "书单"),
        ]),
        routeBranch(t("permissions.nodes.articleCollections"), "/article-collections", "articles", "文章", [
          routeNode(t("permissions.nodes.articleCollectionDetail"), "/article-collections/:collectionId", "articles", "文章"),
        ]),
      ],
    },
    routeNode(t("permissions.nodes.search"), "/search", "library", "藏书楼"),
    routeBranch(t("permissions.nodes.articles"), "/articles", "articles", "文章", [
      routeNode(t("permissions.nodes.articleReader"), "/articles/:articleId", "articles", "文章"),
    ]),
    routeBranch(t("permissions.nodes.notes"), "/annotations", "notes", "阅读笔记", [
      routeNode(t("permissions.nodes.bookNotes"), "/annotations/books", "notes", "阅读笔记"),
      routeNode(t("permissions.nodes.articleNotes"), "/annotations/articles", "notes", "阅读笔记"),
      routeNode(t("permissions.nodes.postDetail"), "/annotations/posts/:kind/:postId", "notes", "阅读笔记"),
    ]),
    routeNode(t("permissions.nodes.vault"), "/vault", "vault", "加密书库"),
  ];
}

function buildSettingsNodeGroups(locale: AppLocale): RolePermissionRouteNode[] {
  return getSettingsGroups(locale)
    .map((group) => ({
      title: group.label,
      value: `settings:${group.key}`,
      children: group.sections
        .filter((section): section is typeof section & { permissionGroup: string } => Boolean(section.permissionGroup))
        .map((section) => ({
          title: section.label,
          route: `/settings${section.hash}`,
          groupKey: resolveSettingsSectionGroupKey(section.hash),
          permissionGroup: section.permissionGroup,
          value: `route:/settings${section.hash}`,
        })),
    }))
    .filter((group) => group.children.length > 0);
}

function flatten(nodes: RolePermissionRouteNode[]): RolePermissionRouteNode[] {
  return nodes.flatMap((node) => [
    ...(node.groupKey || node.permissionGroup ? [node] : []),
    ...(node.children ? flatten(node.children) : []),
  ]);
}

export function getRolePermissionGroups(locale: AppLocale = DEFAULT_LOCALE): RolePermissionRouteNode[] {
  const t: TranslateFn = (key) => translate(locale, key);
  const navigationGroups = buildNavigationGroups(locale);
  const settingsNodeGroups = buildSettingsNodeGroups(locale);
  const mappedGroupKeys = new Set(
    flatten([...navigationGroups, ...settingsNodeGroups])
      .map((node) => node.groupKey)
      .filter((key): key is string => Boolean(key)),
  );
  const extraGroupKeys = [...new Set(permissionCatalog.map((permission) => permissionGroupKey(permission)))]
    .filter((key) => !mappedGroupKeys.has(key));

  return [
    ...navigationGroups,
    { title: t("permissions.nodes.settings"), value: "settings", children: settingsNodeGroups },
    ...(extraGroupKeys.length
      ? [{
        title: t("permissions.nodes.otherPages"),
        value: "other",
        children: extraGroupKeys.map((key) => {
          const sample = permissionCatalog.find((permission) => permissionGroupKey(permission) === key);
          const titleKey = extraGroupTitleKeyByKey[key];
          return {
            title: titleKey ? t(titleKey) : (sample?.group ?? key),
            value: `permission:${key}`,
            groupKey: key,
            permissionGroup: sample?.group,
          };
        }),
      }]
      : []),
  ];
}

export const rolePermissionGroups: RolePermissionRouteNode[] = getRolePermissionGroups(DEFAULT_LOCALE);

export interface PermissionPageOperation { label: string; codes: string[] }
export interface PermissionPageModel { page: RolePermissionRouteNode; accessCodes: string[]; operations: PermissionPageOperation[] }
export interface PermissionTreeRow {
  key: string;
  kind: "group" | "page" | "action";
  title: string;
  pageTitle?: string;
  codes: string[];
  descendantCodes: string[];
  children?: PermissionTreeRow[];
}

function actionsByGroupKey(t: TranslateFn): Partial<Record<PermissionGroupKey, PermissionPageOperation[]>> {
  return {
    reader: [
      { label: t("permissions.actions.readerAnnotate"), codes: ["reader.annotate"] },
      { label: t("permissions.actions.notesEdit"), codes: ["notes.edit"] },
    ],
    knowledge: [{ label: t("permissions.actions.knowledgeGenerate"), codes: ["knowledge.generate"] }],
    virtualLibrary: [],
    booklists: [{ label: t("permissions.actions.booklistsEdit"), codes: ["booklists.edit"] }],
    notes: [{ label: t("permissions.actions.postsWriteEdit"), codes: ["notes.edit"] }],
    roles: [{ label: t("permissions.actions.rolesManage"), codes: ["roles.manage"] }],
    vault: [
      { label: t("permissions.actions.vaultRead"), codes: ["vault.read"] },
      { label: t("permissions.actions.vaultUpload"), codes: ["vault.upload"] },
      { label: t("permissions.actions.vaultDelete"), codes: ["vault.delete"] },
    ],
    settingsRoots: [{ label: t("permissions.actions.settingsRootsEdit"), codes: ["settings.roots.edit"] }],
    settingsOperations: [],
    settingsRecycle: [
      { label: t("permissions.actions.settingsRecycleRestore"), codes: ["settings.recycle.restore"] },
      { label: t("permissions.actions.settingsRecyclePurge"), codes: ["settings.recycle.purge"] },
    ],
    settingsUsers: [
      { label: t("permissions.actions.settingsUsersCreate"), codes: ["settings.users.create"] },
      { label: t("permissions.actions.settingsUsersManage"), codes: ["settings.users.manage"] },
    ],
    settingsSessions: [{ label: t("permissions.actions.settingsSessionsRevoke"), codes: ["settings.sessions.revoke"] }],
    settingsLogs: [],
    settingsSecurity: [{ label: t("permissions.actions.settingsSecurityEdit"), codes: ["settings.security.edit"] }],
    settingsFonts: [{ label: t("permissions.actions.settingsFontsEdit"), codes: ["settings.fonts.edit"] }],
    settingsAi: [{ label: t("permissions.actions.settingsAiEdit"), codes: ["settings.ai.edit"] }],
    settingsMetadata: [{ label: t("permissions.actions.settingsMetadataEdit"), codes: ["settings.metadata.edit"] }],
    settingsSite: [{ label: t("permissions.actions.settingsSiteEdit"), codes: ["settings.site.edit"] }],
    settingsMail: [{ label: t("permissions.actions.settingsMailEdit"), codes: ["settings.mail.edit"] }],
    settingsUpdates: [{ label: t("permissions.actions.settingsUpdatesManage"), codes: ["settings.updates.manage"] }],
  };
}

export function getRolePermissionPages(locale: AppLocale = DEFAULT_LOCALE): RolePermissionRouteNode[] {
  return flatten(getRolePermissionGroups(locale)).filter((page) =>
    Boolean(page.groupKey && permissionCatalog.some((permission) => permissionGroupKey(permission) === page.groupKey)),
  );
}

export const rolePermissionPages = getRolePermissionPages(DEFAULT_LOCALE);

function groupKeyForPage(page: RolePermissionRouteNode): string {
  if (page.groupKey) return page.groupKey;
  const routeCode = resolveRouteCode(page.route);
  const matched = routeCode ? permissionCatalog.find((permission) => permission.code === routeCode) : undefined;
  return matched ? permissionGroupKey(matched) : "";
}

function libraryOperationsForRoute(route: string, t: TranslateFn): PermissionPageOperation[] {
  const update = { label: t("permissions.actions.libraryUpdate"), codes: ["library.edit", "library.organize", "library.files"] };
  const deletion = { label: t("permissions.actions.libraryDelete"), codes: ["library.trash"] };
  if (route === "/library") {
    return [
      { label: t("permissions.actions.libraryUpload"), codes: ["library.upload"] },
      { label: t("permissions.actions.libraryDownload"), codes: ["library.download"] },
      update,
      { label: t("permissions.actions.libraryQuery"), codes: ["library.query"] },
      deletion,
    ];
  }
  if (route.startsWith("/library/books/")) {
    if (route.endsWith("/edit")) return [update];
    return [
      { label: t("permissions.actions.libraryDownload"), codes: ["library.download"] },
      update,
      deletion,
      { label: t("permissions.actions.readerRead"), codes: ["reader.read"] },
      { label: t("permissions.actions.booklistsAdd"), codes: ["booklists.edit"] },
      { label: t("permissions.actions.knowledgeView"), codes: ["knowledge.view"] },
      { label: t("permissions.actions.notesView"), codes: ["notes.view"] },
      { label: t("permissions.actions.postsWriteEdit"), codes: ["notes.edit"] },
    ];
  }
  if (route.startsWith("/library/uploads/")) {
    return [{ label: t("permissions.actions.libraryUpload"), codes: ["library.upload"] }];
  }
  if (route === "/search") {
    return [
      { label: t("permissions.actions.searchBooks"), codes: ["library.query"] },
      { label: t("permissions.actions.searchNotes"), codes: ["notes.view"] },
      { label: t("permissions.actions.searchBooklists"), codes: ["booklists.view"] },
    ];
  }
  return [];
}

function articleOperationsForRoute(route: string, t: TranslateFn): PermissionPageOperation[] {
  if (route.startsWith("/article-collections")) {
    return [{ label: t("permissions.actions.articlesManageCollections"), codes: ["articles.collections.edit"] }];
  }
  if (route === "/articles/:articleId") {
    return [{ label: t("permissions.actions.articlesAnnotate"), codes: ["articles.annotate"] }];
  }
  if (route === "/articles") {
    return [
      { label: t("permissions.actions.articlesManage"), codes: ["articles.edit"] },
      { label: t("permissions.actions.articlesAddToCollection"), codes: ["articles.collections.edit"] },
    ];
  }
  return [];
}

function resolveOperationsForPage(
  groupKey: string,
  route: string,
  t: TranslateFn,
): PermissionPageOperation[] {
  if (groupKey === "library") return libraryOperationsForRoute(route, t);
  if (groupKey === "articles") return articleOperationsForRoute(route, t);
  if ((groupKey === "settingsAi" || groupKey === "settingsMetadata") && route === "/settings#services/metadata") {
    return [{ label: t("permissions.actions.settingsMetadataEdit"), codes: ["settings.metadata.edit"] }];
  }
  return actionsByGroupKey(t)[groupKey as PermissionGroupKey] ?? [];
}

export function permissionPageModel(
  page: RolePermissionRouteNode,
  locale: AppLocale = DEFAULT_LOCALE,
): PermissionPageModel {
  const t: TranslateFn = (key) => translate(locale, key);
  const groupKey = groupKeyForPage(page);
  const groupPermissions = permissionCatalog.filter((permission) => permissionGroupKey(permission) === groupKey);
  const routeCode = resolveRouteCode(page.route);
  const accessCodes = routeCode && permissionCatalog.some((permission) => permission.code === routeCode && permission.kind === "page")
    ? [routeCode]
    : groupPermissions.filter((permission) => permission.kind === "page").map((permission) => permission.code);

  const operations = resolveOperationsForPage(groupKey, page.route ?? "", t).filter((operation) =>
    operation.codes.every((code) => permissionCatalog.some((permission) => permission.code === code)),
  );
  return { page, accessCodes, operations };
}

function sameCodeSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((code) => right.includes(code));
}

function uniqueCodes(codes: readonly string[]): string[] {
  return [...new Set(codes)];
}

function toPermissionTreeRow(node: RolePermissionRouteNode, locale: AppLocale): PermissionTreeRow | null {
  const isGroup = !node.groupKey && !node.permissionGroup;
  if (isGroup) {
    const children = (node.children ?? [])
      .map((child) => toPermissionTreeRow(child, locale))
      .filter((child): child is PermissionTreeRow => child !== null);
    if (children.length === 0) return null;
    return {
      key: node.value,
      kind: "group",
      title: node.title,
      codes: [],
      descendantCodes: uniqueCodes(children.flatMap((child) => child.descendantCodes)),
      children,
    };
  }

  const model = permissionPageModel(node, locale);
  const actionRows: PermissionTreeRow[] = model.operations
    .filter((operation) => !sameCodeSet(operation.codes, model.accessCodes))
    .map((operation) => ({
      key: `${node.value}::action:${operation.codes.join("|")}`,
      kind: "action",
      title: operation.label,
      pageTitle: node.title,
      codes: operation.codes,
      descendantCodes: uniqueCodes(operation.codes),
    }));
  const childPageRows = (node.children ?? [])
    .map((child) => toPermissionTreeRow(child, locale))
    .filter((child): child is PermissionTreeRow => child !== null);
  const children = [...actionRows, ...childPageRows];
  const descendantCodes = uniqueCodes([
    ...model.accessCodes,
    ...children.flatMap((child) => child.descendantCodes),
  ]);
  return {
    key: node.value,
    kind: "page",
    title: node.title,
    codes: model.accessCodes,
    descendantCodes,
    ...(children.length > 0 ? { children } : {}),
  };
}

export function getRolePermissionTreeRows(locale: AppLocale = DEFAULT_LOCALE): PermissionTreeRow[] {
  return getRolePermissionGroups(locale)
    .map((node) => toPermissionTreeRow(node, locale))
    .filter((node): node is PermissionTreeRow => node !== null);
}

export function collectExpandablePermissionRowKeys(rows: readonly PermissionTreeRow[]): string[] {
  return rows.flatMap((row) =>
    row.children?.length ? [row.key, ...collectExpandablePermissionRowKeys(row.children)] : [],
  );
}
