import { useEffect, useRef, useState, type PropsWithChildren } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import catalog from "../../../server/src/main/resources/role-permissions.json";
import { api, request } from "../api/client";
import { useAuth } from "./AuthContext";
import type { UserRole } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import { translate } from "../i18n/messages";
import { AccessDeniedPage } from "../pages/AccessDeniedPage";
import { Button } from "../ui/buttons";
import { CircularProgress } from "../ui/feedback";
import { HttpErrorPage, pageFailure } from "../pages/HttpErrorPage";
import { normalizeSettingsHash } from "../pages/settings-navigation";

export interface PermissionDefinition {
  code: string;
  group: string;
  groupKey?: string;
  label: string;
  kind: string;
  roles: UserRole[];
  requires: string[];
}

export type PermissionGroupKey =
  | "library"
  | "reader"
  | "knowledge"
  | "virtualLibrary"
  | "articles"
  | "booklists"
  | "notes"
  | "vault"
  | "settingsRoots"
  | "settingsOperations"
  | "settingsRecycle"
  | "settingsUsers"
  | "settingsSessions"
  | "settingsLogs"
  | "settingsSecurity"
  | "settingsFonts"
  | "settingsAi"
  | "settingsMetadata"
  | "settingsSite"
  | "settingsMail"
  | "roles"
  | "settingsUpdates";

const codePrefixGroupKey: ReadonlyArray<readonly [string, PermissionGroupKey]> = [
  ["library.", "library"],
  ["reader.", "reader"],
  ["knowledge.", "knowledge"],
  ["virtual.", "virtualLibrary"],
  ["articles.", "articles"],
  ["booklists.", "booklists"],
  ["notes.", "notes"],
  ["vault.", "vault"],
  ["settings.roots.", "settingsRoots"],
  ["settings.operations.", "settingsOperations"],
  ["settings.recycle.", "settingsRecycle"],
  ["settings.users.", "settingsUsers"],
  ["settings.sessions.", "settingsSessions"],
  ["settings.logs.", "settingsLogs"],
  ["settings.security.", "settingsSecurity"],
  ["settings.fonts.", "settingsFonts"],
  ["settings.ai.", "settingsAi"],
  ["settings.metadata.", "settingsAi"],
  ["settings.site.", "settingsSite"],
  ["settings.mail.", "settingsMail"],
  ["roles.", "roles"],
  ["settings.updates.", "settingsUpdates"],
];

export function permissionGroupKey(permission: Pick<PermissionDefinition, "code" | "groupKey">): string {
  if (permission.groupKey?.trim()) return permission.groupKey.trim();
  const matched = codePrefixGroupKey.find(([prefix]) => permission.code.startsWith(prefix));
  if (matched) return matched[1];
  return permission.code.split(".")[0] || permission.code;
}

export const permissionCatalog = catalog as PermissionDefinition[];
export interface RolePolicy { revision: number; grants: Record<UserRole, string[]> }
interface PermissionSnapshot { role: UserRole; revision: number; grants: string[] }
export const defaultGrants = (role: UserRole) => permissionCatalog.filter(p => p.roles.includes(role)).map(p => p.code);
const demoKey = "humite-demo-role-permissions";
export function demoRolePolicy(): RolePolicy {
  try {
    const stored = sessionStorage.getItem(demoKey);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<RolePolicy>;
      return {
        revision: parsed.revision ?? 0,
        grants: {
          OWNER: parsed.grants?.OWNER ?? defaultGrants("OWNER"),
          ADMIN: parsed.grants?.ADMIN ?? defaultGrants("ADMIN"),
          MEMBER: parsed.grants?.MEMBER ?? defaultGrants("MEMBER"),
          GUEST: parsed.grants?.GUEST ?? defaultGrants("GUEST"),
        },
      };
    }
  } catch { /* A blocked store retains built-in defaults. */ }
  return {
    revision: 0,
    grants: {
      OWNER: defaultGrants("OWNER"),
      ADMIN: defaultGrants("ADMIN"),
      MEMBER: defaultGrants("MEMBER"),
      GUEST: defaultGrants("GUEST"),
    },
  };
}
export const rolePermissionApi = {
  policy: () => api.isDemo ? Promise.resolve(demoRolePolicy()) : request<RolePolicy>("/role-permissions"),
  save: async (policy: RolePolicy) => {
    const grants = { ADMIN: policy.grants.ADMIN, MEMBER: policy.grants.MEMBER, GUEST: policy.grants.GUEST };
    if (!api.isDemo) return request<RolePolicy>("/role-permissions", { method: "PUT", body: JSON.stringify({ revision: policy.revision, grants }) });
    if (demoRolePolicy().revision !== policy.revision) throw new Error(translate(getActiveLocale(), "permissions.demoRevisionConflict"));
    const result = { revision: policy.revision + 1, grants: { ...grants, OWNER: defaultGrants("OWNER") } };
    sessionStorage.setItem(demoKey, JSON.stringify(result)); return result;
  },
};
export const settingsPermissions: Record<string, string> = {
  "#catalog/library-roots": "settings.roots.view", "#catalog/operations": "settings.operations.view", "#catalog/recycle-bin": "settings.recycle.view",
  "#users": "settings.users.view", "#users/roles": "roles.manage", "#users/sessions": "settings.sessions.view", "#users/logins": "settings.logs.view", "#users/security": "settings.security.view",
  "#services/personalization": "settings.site.view", "#services/reader-fonts": "settings.fonts.view", "#services/mail": "settings.mail.view", "#services/ai": "settings.ai.view", "#services/metadata": "settings.metadata.view",
  "#system/updates": "settings.updates.view",
};
export function routePermission(path: string, hash = ""): string | undefined {
  if (path === "/settings") {
    if (hash === "#recovery-email" || hash === "#display-books") return undefined;
    return settingsPermissions[normalizeSettingsHash(hash)];
  }
  if (path === "/admin/users") return "settings.users.view";
  if (path === "/admin/library-roots") return "settings.roots.view";
  if (path === "/admin/file-operations") return "settings.operations.view";
  if (path.includes("recycle-bin")) return "settings.recycle.view";
  if (path === "/admin/reader-fonts") return "settings.fonts.view";
  if (path === "/admin/updates") return "settings.updates.view";
  if (path === "/library/overview") return "library.overview";
  if (path.startsWith("/library/uploads/")) return "library.view";
  if (/^\/library\/books\/[^/]+\/edit$/.test(path)) return "library.edit";
  if (/^\/library\/books\/[^/]+\/?$/.test(path)) return "library.details.view";
  if (path === "/search") return "library.search.view";
  if (path.startsWith("/library") || path.startsWith("/categories")) return "library.view";
  if (path.startsWith("/reader/")) return "reader.read";
  if (/^\/article-collections\/[^/]+\/?$/.test(path)) return "articles.collections.details.view";
  if (/^\/article-collections\/?$/.test(path)) return "articles.collections.view";
  if (/^\/articles\/[^/]+\/?$/.test(path)) return "articles.read";
  if (path.startsWith("/articles")) return "articles.view";
  if (/^\/annotations\/books\/?$/.test(path)) return "notes.books.view";
  if (/^\/annotations\/articles\/?$/.test(path)) return "notes.articles.view";
  if (path.startsWith("/annotations/posts/")) return "notes.posts.view";
  if (path.startsWith("/annotations")) return "notes.view";
  if (/^\/booklists\/[^/]+\/?$/.test(path)) return "booklists.details.view";
  if (path.startsWith("/booklists")) return "booklists.view";
  if (path === "/knowledge-graph") return "knowledge.view";
  if (path === "/virtual-library") return "virtual.view";
  if (path === "/vault") return "vault.use";
  return undefined;
}
export function usePermissions() {
  const { locale } = useI18n();
  const { user, ready: authReady } = useAuth();
  const query = useQuery({
    queryKey: ["role-permissions-current", user?.id ?? "guest", locale],
    enabled: authReady && !api.isDemo,
    queryFn: () => request<PermissionSnapshot>("/auth/permissions"),
    placeholderData: (previousData, previousQuery) => (
      previousQuery?.queryKey[1] === (user?.id ?? "guest") ? previousData : undefined
    ),
    staleTime: 10_000,
    retry: false,
  });
  const roleKey: UserRole = user?.role ?? "GUEST";
  const demo = api.isDemo ? demoRolePolicy() : undefined;
  const grants = api.isDemo
    ? (roleKey === "OWNER" ? defaultGrants("OWNER") : demo?.grants[roleKey] ?? [])
    : query.isError
      ? []
      : query.data?.grants ?? [];
  const can = (code: string) => grants.includes(code);
  const canVisit = (path: string, hash = "") => {
    const pathname = path.split("?")[0];
    if (pathname === "/discover" || pathname.startsWith("/discover/")) {
      return can("booklists.view") || (Boolean(user) && can("articles.collections.view"));
    }
    if (pathname === "/settings") {
      if (!user) return false;
      if (hash === "#recovery-email" || hash === "#display-books") return true;
      const normalized = normalizeSettingsHash(hash);
      if (!normalized) return Object.values(settingsPermissions).some(can);
      const sectionPermission = settingsPermissions[normalized];
      return sectionPermission ? can(sectionPermission) : Object.values(settingsPermissions).some(can);
    }
    if (!user && (
      pathname === "/library/overview"
      || pathname.startsWith("/library/uploads/")
      || /^\/library\/books\/[^/]+\/edit$/.test(pathname)
      || pathname === "/vault"
      || pathname.startsWith("/vault/")
      || pathname === "/profile"
      || pathname === "/recycle-bin"
      || pathname.startsWith("/admin/")
      || pathname === "/article-collections"
      || pathname.startsWith("/article-collections/")
      || pathname === "/annotations"
      || pathname.startsWith("/annotations/")
    )) {
      return false;
    }
    const permission = routePermission(pathname, hash);
    return !permission || can(permission);
  };
  return { can, canVisit, grants, role: query.data?.role ?? (user?.role ?? "GUEST"), ready: authReady && (api.isDemo || query.isSuccess), error: query.isError,
    requestError: query.error, fetching: query.isFetching, retry: query.refetch };
}
/** Guard before children mount: hiding navigation alone cannot protect queries or a bookmarked route. */
export function PermissionBoundary({ children }: PropsWithChildren) {
  const { locale, t } = useI18n();
  const { user } = useAuth();
  const access = usePermissions(); const location = useLocation(); const client = useQueryClient();
  const [lastError, setLastError] = useState<{ error: unknown } | null>(null);
  const failure = access.error
    ? pageFailure(access.requestError, locale)
    : !access.ready && lastError
      ? pageFailure(lastError.error, locale)
      : null;
  useEffect(() => {
    if (access.error) setLastError({ error: access.requestError });
    else if (access.ready) setLastError(null);
  }, [access.error, access.requestError, access.ready]);
  const recovering = failure !== null;
  useEffect(() => {
    if (api.isDemo) return;
    const timer = window.setInterval(() => { void client.invalidateQueries({ queryKey: ["role-permissions-current"] }); }, recovering ? 5_000 : 10_000);
    return () => window.clearInterval(timer);
  }, [client, recovering]);
  const previous = useRef<string | undefined>(undefined);
  const signature = [...access.grants].sort().join("|");
  useEffect(() => {
    if (!access.ready) return;
    if (previous.current !== undefined && previous.current !== signature) {
      void client.cancelQueries({ predicate: query => query.queryKey[0] !== "role-permissions-current" });
      client.removeQueries({ predicate: query => query.queryKey[0] !== "role-permissions-current" });
    }
    previous.current = signature;
  }, [access.ready, client, signature]);
  if (failure !== null) return <HttpErrorPage failure={failure} title={t("permissions.loadErrorTitle")}
    actions={<Button disabled={access.fetching} onClick={() => void access.retry()}>{access.fetching ? t("common.retrying") : t("common.retry")}</Button>} />;
  if (!access.ready) return <CircularProgress />;
  if (!access.canVisit(location.pathname, location.hash)) {
    return (
      <AccessDeniedPage
        reason={user ? "INSUFFICIENT_ROLE" : "AUTHENTICATION_REQUIRED"}
        returnTo={`${location.pathname}${location.search}${location.hash}`}
        hidePublicCatalog={!user && !access.canVisit("/library")}
      />
    );
  }
  return children;
}
