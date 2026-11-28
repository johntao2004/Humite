import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { permissionCatalog, defaultGrants, rolePermissionApi, type RolePolicy } from "../auth/permissions";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Stack, Typography } from "../ui/primitives";
import { DataTable, Skeleton, TreeSelect } from "../ui/antd";
import { useConfirmation } from "../ui/confirmations";
import { Checkbox } from "../ui/forms";
import { tokens } from "../theme/tokens";
import type { UserRole } from "../domain/types";
import { getRolePermissionGroups, getRolePermissionPages, permissionPageModel } from "./role-permission-groups";
import type { RolePermissionRouteNode } from "./role-permission-groups";
import "./settings-page.css";

interface PermissionTreeOption { title: string; value: string; selectable: boolean; children?: PermissionTreeOption[] }

type SaveErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function RolePermissionsPage() {
  const { locale, t } = useI18n();
  const modal = useConfirmation();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["role-policy"], queryFn: rolePermissionApi.policy });
  const groups = useMemo(() => getRolePermissionGroups(locale), [locale]);
  const pages = useMemo(() => getRolePermissionPages(locale), [locale]);
  const [draft, setDraft] = useState<RolePolicy | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<SaveErrorState>(null);
  const [selectedPage, setSelectedPage] = useState(() => pages[0]?.value ?? "");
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
    const values = new Set(policy.grants[role]);
    const eligible = codes.filter(code => permissionCatalog.find(permission => permission.code === code)?.roles.includes(role));
    if (enabled) {
      const enable = (code: string) => {
        permissionCatalog.find(permission => permission.code === code)?.requires.forEach(enable);
        if (permissionCatalog.find(permission => permission.code === code)?.roles.includes(role)) values.add(code);
      };
      eligible.forEach(enable);
    } else {
      eligible.forEach(code => values.delete(code));
      let changed: boolean;
      do { changed = false; permissionCatalog.forEach(permission => { if (values.has(permission.code) && permission.requires.some(required => !values.has(required))) { values.delete(permission.code); changed = true; } }); } while (changed);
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
  const roles: UserRole[] = ["ADMIN", "MEMBER"];
  const selectedNode = pages.find(page => page.value === selectedPage);
  const pageModel = selectedNode ? permissionPageModel(selectedNode, locale) : undefined;
  const rows = pageModel ? [
    ...(pageModel.accessCodes.length ? [{ key: "access", label: t("permissions.editor.pageAccess"), codes: pageModel.accessCodes }] : []),
    ...pageModel.operations.map(operation => ({ key: operation.codes.join("|"), label: operation.label, codes: operation.codes })),
  ] : [];
  const pageTitle = selectedNode?.title ?? selectedPage;
  const changeCount = roles.reduce((count, role) => count + permissionCatalog.filter(permission =>
    Boolean(policy.grants[role]?.includes(permission.code)) !== Boolean(query.data?.grants[role]?.includes(permission.code))).length, 0);
  const treeNode = (node: RolePermissionRouteNode): PermissionTreeOption => ({
    title: node.title,
    value: node.value,
    selectable: Boolean(node.permissionGroup),
    children: node.children?.map(child => treeNode(child)),
  });
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t("permissions.editor.saveError");
  return (
    <Stack spacing={3}>
      <div className="bk-role-permissions-actions">
        <Button
          disabled={busy}
          onClick={() => {
            setDraft({ ...policy, grants: { OWNER: defaultGrants("OWNER"), ADMIN: defaultGrants("ADMIN"), MEMBER: defaultGrants("MEMBER") } });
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
      {changeCount > 0 && <Typography role="status" color="text.secondary">{t("permissions.editor.pendingChanges", { count: changeCount })}</Typography>}
      {savedNotice && <Alert severity="success">{t("permissions.editor.savedNotice")}</Alert>}
      {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
      <Stack spacing={2}>
        <Typography component="label" htmlFor="role-permission-page">{t("permissions.editor.selectPageLabel")}</Typography>
        <TreeSelect
          id="role-permission-page"
          aria-label={t("permissions.editor.selectPageAriaLabel")}
          value={selectedPage}
          onChange={setSelectedPage}
          showSearch
          treeNodeFilterProp="title"
          treeDefaultExpandAll
          style={{ width: "100%" }}
          treeData={groups.map(group => treeNode(group))}
        />
      </Stack>
      <Stack spacing={2} component="section" aria-label={t("permissions.editor.sectionAriaLabel", { page: pageTitle })} sx={{ minWidth: 0 }}>
        <Typography component="h3" variant="h6">{pageTitle}</Typography>
        <DataTable
          key={selectedPage}
          aria-label={t("permissions.editor.matrixAriaLabel", { page: pageTitle })}
          rowKey="key"
          dataSource={rows}
          tableLayout="fixed"
          columns={[
            { title: t("permissions.editor.functionColumn"), key: "function", render: (_, row) => <Typography sx={{ overflowWrap: "anywhere" }}>{row.label}</Typography> },
            ...roles.map(role => {
              const roleLabel = t(`profile.roles.${role}`);
              return {
                title: roleLabel,
                key: role,
                align: "center" as const,
                width: tokens.layout.touchTarget * 2,
                render: (_: unknown, row: typeof rows[number]) => {
                  const codes = row.codes.filter(code => permissionCatalog.find(permission => permission.code === code)?.roles.includes(role));
                  const enabled = codes.filter(code => policy.grants[role]?.includes(code)).length;
                  return (
                    <Checkbox
                      aria-label={t("permissions.editor.checkboxAriaLabel", { role: roleLabel, action: row.label })}
                      checked={codes.length > 0 && enabled === codes.length}
                      indeterminate={enabled > 0 && enabled < codes.length}
                      disabled={busy || codes.length === 0}
                      onChange={event => toggleMany(role, codes, event.target.checked)}
                    />
                  );
                },
              };
            }),
          ]}
        />
      </Stack>
    </Stack>
  );
}
