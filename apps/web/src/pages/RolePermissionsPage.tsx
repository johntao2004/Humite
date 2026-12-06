import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { permissionCatalog, defaultGrants, rolePermissionApi, type RolePolicy } from "../auth/permissions";
import { useI18n } from "../i18n/I18nContext";
import { useIsMobileViewport } from "../hooks/useIsMobileViewport";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Stack, Typography } from "../ui/primitives";
import { DataTable, Skeleton } from "../ui/antd";
import { useConfirmation } from "../ui/confirmations";
import { Checkbox } from "../ui/forms";
import { tokens } from "../theme/tokens";
import type { UserRole } from "../domain/types";
import {
  collectExpandablePermissionRowKeys,
  getRolePermissionTreeRows,
  type PermissionTreeRow,
} from "./role-permission-groups";
import "./settings-page.css";

type SaveErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

const EDITABLE_ROLES: readonly UserRole[] = ["ADMIN", "MEMBER", "GUEST"];
const ALL_CATALOG_CODES = new Set(permissionCatalog.map((permission) => permission.code));
const DEFAULT_EXPANDED_GROUP_KEYS = ["nav:library", "nav:discover", "settings"];

export function RolePermissionsPage() {
  const { locale, t } = useI18n();
  const isMobile = useIsMobileViewport();
  const modal = useConfirmation();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["role-policy"], queryFn: rolePermissionApi.policy });
  const treeRows = useMemo(() => getRolePermissionTreeRows(locale), [locale]);
  const allExpandableKeys = useMemo(() => collectExpandablePermissionRowKeys(treeRows), [treeRows]);
  const [expandedRowKeys, setExpandedRowKeys] = useState<string[]>(() =>
    DEFAULT_EXPANDED_GROUP_KEYS.filter((key) => allExpandableKeys.includes(key)),
  );
  const [draft, setDraft] = useState<RolePolicy | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<SaveErrorState>(null);
  const policy = draft ?? query.data;
  if (query.isPending) return <Skeleton active />;
  if (!policy) {
    return (
      <Alert severity="error" action={<Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>}>
        {t("permissions.editor.loadError")}
      </Alert>
    );
  }

  const toggleMany = (role: UserRole, codes: string[], enabled: boolean) => {
    if (role === "OWNER") return;
    const values = new Set(policy.grants[role] ?? []);
    const validCodes = codes.filter((code) => ALL_CATALOG_CODES.has(code));
    if (enabled) {
      const enable = (code: string) => {
        const definition = permissionCatalog.find((permission) => permission.code === code);
        if (!definition || values.has(code)) return;
        definition.requires.forEach(enable);
        values.add(code);
      };
      validCodes.forEach(enable);
    } else {
      validCodes.forEach((code) => values.delete(code));
      let changed: boolean;
      do {
        changed = false;
        permissionCatalog.forEach((permission) => {
          if (values.has(permission.code) && permission.requires.some((required) => !values.has(required))) {
            values.delete(permission.code);
            changed = true;
          }
        });
      } while (changed);
    }
    setDraft({ ...policy, grants: { ...policy.grants, [role]: [...values] } });
    setSavedNotice(false);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await rolePermissionApi.save(policy);
      client.setQueryData(["role-policy"], result);
      setDraft(null);
      await client.invalidateQueries({ queryKey: ["role-permissions-current"] });
      setSavedNotice(true);
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "fallback" },
      );
    } finally {
      setBusy(false);
    }
  };

  const changeCount = EDITABLE_ROLES.reduce((count, role) => count + permissionCatalog.filter((permission) =>
    Boolean(policy.grants[role]?.includes(permission.code)) !== Boolean(query.data?.grants[role]?.includes(permission.code))).length, 0);
  const allExpanded = allExpandableKeys.length > 0 && allExpandableKeys.every((key) => expandedRowKeys.includes(key));
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t("permissions.editor.saveError");

  return (
    <Stack spacing={3}>
      <div className="bk-role-permissions-actions">
        <Button
          disabled={busy || allExpandableKeys.length === 0}
          onClick={() => setExpandedRowKeys(allExpanded ? [] : allExpandableKeys)}
        >
          {allExpanded ? t("permissions.editor.collapseAll") : t("permissions.editor.expandAll")}
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            setDraft({
              ...policy,
              grants: {
                OWNER: defaultGrants("OWNER"),
                ADMIN: defaultGrants("ADMIN"),
                MEMBER: defaultGrants("MEMBER"),
                GUEST: defaultGrants("GUEST"),
              },
            });
            setSavedNotice(false);
          }}
        >
          {t("permissions.editor.resetDefaults")}
        </Button>
        <Button disabled={busy} onClick={() => { setDraft(null); setError(null); setSavedNotice(false); void query.refetch(); }}>
          {t("permissions.editor.reload")}
        </Button>
        <Button
          variant="contained"
          disabled={!changeCount || busy}
          onClick={() =>
            modal.confirm(({ t: liveT }) => ({
              title: liveT("permissions.editor.confirmTitle"),
              content: liveT("permissions.editor.confirmContent"),
              okText: liveT("permissions.editor.saveAction"),
              cancelText: liveT("common.cancel"),
              onOk: save,
            }))
          }
        >
          {t("permissions.editor.saveAction")}
        </Button>
      </div>
      {savedNotice && <Alert severity="success">{t("permissions.editor.savedNotice")}</Alert>}
      {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
      <section aria-label={t("permissions.editor.treeAriaLabel")} className="bk-role-permissions-tree">
        <DataTable<PermissionTreeRow>
          aria-label={t("permissions.editor.treeAriaLabel")}
          rowKey="key"
          size="middle"
          pagination={false}
          dataSource={treeRows}
          scroll={isMobile ? undefined : { x: "max-content" }}
          expandable={{
            expandedRowKeys,
            indentSize: isMobile ? 10 : 18,
            onExpandedRowsChange: (keys) => setExpandedRowKeys(keys.map(String)),
          }}
          columns={[
            {
              title: t("permissions.editor.functionColumn"),
              key: "function",
              render: (_, row) => (
                <Typography
                  component="span"
                  sx={{
                    fontWeight: row.kind === "group"
                      ? tokens.typography.fontWeight.semibold
                      : tokens.typography.fontWeight.regular,
                    overflowWrap: "anywhere",
                  }}
                >
                  {row.title}
                </Typography>
              ),
            },
            ...EDITABLE_ROLES.map((role) => {
              const roleLabel = t(`profile.roles.${role}`);
              return {
                title: <span className="bk-role-permissions-role-heading">{roleLabel}</span>,
                key: role,
                align: "center" as const,
                width: isMobile ? 54 : tokens.layout.touchTarget * 2,
                render: (_: unknown, row: PermissionTreeRow) => {
                  const granted = new Set(policy.grants[role] ?? []);
                  const targetCodes = row.kind === "page" ? row.codes : row.descendantCodes;
                  const enabledCount = targetCodes.filter((code) => granted.has(code)).length;
                  const checked = targetCodes.length > 0 && enabledCount === targetCodes.length;
                  const indeterminate = row.kind !== "page" && enabledCount > 0 && enabledCount < targetCodes.length;
                  const ariaLabel = row.kind === "action" && row.pageTitle
                    ? t("permissions.editor.childCheckboxAriaLabel", { role: roleLabel, page: row.pageTitle, action: row.title })
                    : t("permissions.editor.checkboxAriaLabel", { role: roleLabel, action: row.title });
                  return (
                    <Checkbox
                      aria-label={ariaLabel}
                      checked={checked}
                      indeterminate={indeterminate}
                      disabled={busy}
                      onChange={(event) => toggleMany(role, targetCodes, event.target.checked)}
                    />
                  );
                },
              };
            }),
          ]}
        />
      </section>
    </Stack>
  );
}
