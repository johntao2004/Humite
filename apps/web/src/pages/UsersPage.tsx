import { paginationControlProps, useTablePagination } from "../ui/table-pagination";
import { Pagination } from "../ui/antd";
import { usePermissions } from "../auth/permissions";
import { UserRoleControl } from "../components/UserRoleControl";
// 账户管理提交创建、状态与凭据操作；临时密码展示不进入普通持久偏好。
// Account management submits creation/status/credential actions; temporary credentials are not ordinary persisted preferences.
import { EmptyState } from "../ui/empty-state";
import { DeleteUserDialog } from "../components/DeleteUserDialog";
import { RevokeSessionsDialog } from "../components/RevokeSessionsDialog";
import { DataTable, Form, Input, Select, TableAction } from "@/ui/antd";
import { IconButton } from "@/ui/buttons";
import { ContentCopyRounded } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Avatar } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Chip } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { Dialog } from "@/ui/overlays";
import { DialogActions } from "@/ui/overlays";
import { DialogContent } from "@/ui/overlays";
import { DialogTitle } from "@/ui/overlays";
import { Divider } from "@/ui/feedback";
import { Snackbar } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { Switch } from "@/ui/forms";
import { Typography } from "@/ui/primitives";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useContext, useEffect } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ActionToolbar, EmbeddedSettingsContext, PageContainer, PageHeader } from "../components/PageHeader";
import type { ManagedUser, SessionUser, UserRole } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import type { TranslationParams } from "../i18n/types";
import { tokens } from "../theme/tokens";

type UsersNotice =
  | { kind: "key"; key: MessageKey; params?: TranslationParams }
  | { kind: "raw"; message: string }
  | null;

type DialogErrorState =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

const dialogViewportMaxHeight = `calc(100dvh - ${tokens.spacing[6]}px)`;

export function UsersPage() {
  const { t, locale, formatDateTime } = useI18n();
  const embedded = useContext(EmbeddedSettingsContext);
  const { user: sessionUser } = useAuth();
  const { can } = usePermissions();
  const client = useQueryClient();
  const usersQuery = useQuery({ queryKey: ["users", locale], queryFn: api.listUsers });
  const { pagination, offset, pageSize } = useTablePagination(usersQuery.data?.length ?? 0);
  const mobilePagination = paginationControlProps(pagination);
  const [createOpen, setCreateOpen] = useState(false);
  const [credentials, setCredentials] = useState<{ username: string; temporaryPassword: string } | null>(null);
  const [notice, setNotice] = useState<UsersNotice>(null);
  const [revokeTarget, setRevokeTarget] = useState<ManagedUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ManagedUser | null>(null);

  const toggle = async (user: ManagedUser) => {
    try {
      const updated = await api.toggleUser(user.id);
      client.setQueryData<ManagedUser[]>(["users", locale], (current = []) => current.map((item) => item.id === updated.id ? updated : item));
      client.removeQueries({ queryKey: ["users"], predicate: (item) => item.queryKey[1] !== locale });
      setNotice({
        kind: "key",
        key: updated.status === "ACTIVE" ? "settings.users.notices.enabled" : "settings.users.notices.disabled",
        params: { name: updated.displayName },
      });
    } catch (reason) {
      setNotice(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.users.notices.actionFailed" },
      );
    }
  };

  const resetPassword = async (user: ManagedUser) => {
    try {
      const result = await api.resetTemporaryPassword(user.id);
      client.setQueryData<ManagedUser[]>(["users", locale], (current = []) => current.map((item) => item.id === user.id ? { ...item, mustChangePassword: true } : item));
      client.removeQueries({ queryKey: ["users"], predicate: (item) => item.queryKey[1] !== locale });
      setCredentials(result);
    } catch (reason) {
      setNotice(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.users.notices.resetFailed" },
      );
    }
  };

  const formatLastLogin = (value?: string) =>
    value
      ? formatDateTime(value, { dateStyle: "medium", timeStyle: "short" })
      : t("settings.users.neverSignedIn");

  const noticeMessage =
    notice === null ? "" : notice.kind === "raw" ? notice.message : t(notice.key, notice.params);

  return (
    <PageContainer>
      {embedded ? (
        <Stack sx={{ mb: 2 }}>
          <ActionToolbar>
            <Button variant="contained" disabled={!can("settings.users.create")} onClick={() => setCreateOpen(true)}>
              {t("settings.users.createButton")}
            </Button>
          </ActionToolbar>
        </Stack>
      ) : (
        <PageHeader
          title={t("settings.users.title")}
          action={
            <Button variant="contained" disabled={!can("settings.users.create")} onClick={() => setCreateOpen(true)}>
              {t("settings.users.createButton")}
            </Button>
          }
        />
      )}

      {usersQuery.isPending ? <Stack sx={{ alignItems: "center", py: 10 }}><CircularProgress /></Stack> : (
        <>
          <Box sx={{ display: { xs: "none", sm: "block" } }}>
            <DataTable<ManagedUser>
              aria-label={t("settings.users.tableAriaLabel")}
              locale={{ emptyText: <EmptyState compact title={t("settings.users.empty")} /> }}
              rowKey="id"
              size="middle"
              pagination={pagination}
              dataSource={usersQuery.data ?? []}
              scroll={{ x: "max-content" }}
              columns={[
                { title: t("settings.users.columns.user"), key: "identity", render: (_, user) => <UserIdentity user={user} sessionUser={sessionUser} /> },
                { title: t("settings.users.columns.role"), key: "role", render: (_, user) => <UserRoleChip user={user} /> },
                { title: t("settings.users.columns.status"), key: "status", render: (_, user) => <UserStatus user={user} /> },
                { title: t("settings.users.columns.lastLogin"), dataIndex: "lastLoginAt", render: (value) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatLastLogin(value)}</Box> },
                { title: t("settings.users.columns.enabled"), key: "enabled", width: tokens.spacing[16], render: (_, user) => (
                  <Switch
                    checked={user.status === "ACTIVE"}
                    disabled={!can("settings.users.manage") || !canToggleAccount(user, sessionUser, can("roles.manage"))}
                    onChange={() => void toggle(user)}
                    slotProps={{
                      input: {
                        "aria-label": user.status === "ACTIVE"
                          ? t("settings.users.actions.disableAriaLabel", { name: user.displayName })
                          : t("settings.users.actions.enableAriaLabel", { name: user.displayName }),
                      },
                    }}
                  />
                ) },
                { title: t("settings.users.columns.actions"), key: "actions", render: (_, user) => (can("roles.manage") && user.role !== "OWNER") || (can("settings.users.manage") && canManageAccountActions(user, sessionUser, can("roles.manage"))) ? (
                  <Stack direction="row" spacing={1} sx={{ flexWrap: "nowrap", alignItems: "center", whiteSpace: "nowrap" }}>
                    <UserRoleControl user={user} />
                    {can("settings.users.manage") && canManageAccountActions(user, sessionUser, can("roles.manage")) && <>
                      <TableAction onClick={() => void resetPassword(user)}>{t("settings.users.actions.temporaryPassword")}</TableAction>
                      <TableAction onClick={() => setRevokeTarget(user)}>{t("settings.users.actions.revokeSessions")}</TableAction>
                      <TableAction
                        danger
                        aria-label={t("settings.users.actions.deleteAriaLabel", { name: user.displayName })}
                        onClick={() => setDeleteTarget(user)}
                      >
                        {t("settings.users.actions.delete")}
                      </TableAction>
                    </>}
                  </Stack>
                ) : "—" },
              ]}
            />
          </Box>
          <Stack component="section" aria-label={t("settings.users.mobileListAriaLabel")} spacing={2} sx={{ display: { xs: "flex", sm: "none" } }}>
            {usersQuery.isSuccess && usersQuery.data.length === 0 && <EmptyState compact title={t("settings.users.empty")} />}
            {(usersQuery.data ?? []).slice(offset, offset + pageSize).map((user) => (
              <UserCard
                key={user.id}
                user={user}
                sessionUser={sessionUser}
                onDelete={async user => { setDeleteTarget(user); }}
                onResetPassword={resetPassword}
                onRevokeSessions={async user => { setRevokeTarget(user); }}
                onToggle={toggle}
              />
            ))}
            <Pagination {...mobilePagination} />
          </Stack>
        </>
      )}

      <CreateUserDialog
        open={createOpen}
        allowAdmin={sessionUser?.role === "OWNER" || can("roles.manage")}
        onClose={() => setCreateOpen(false)}
        onCreated={(result) => {
          client.setQueryData<ManagedUser[]>(["users", locale], (current = []) => [result.user, ...current]);
          client.removeQueries({ queryKey: ["users"], predicate: (item) => item.queryKey[1] !== locale });
          setCredentials({ username: result.user.username, temporaryPassword: result.temporaryPassword });
          setCreateOpen(false);
        }}
      />
      <RevokeSessionsDialog
        target={revokeTarget}
        onClose={() => setRevokeTarget(null)}
        onRevoked={() => {
          setNotice({ kind: "key", key: "settings.users.notices.sessionsRevoked" });
          void client.invalidateQueries({ queryKey: ["active-sessions"] });
        }}
      />
      <DeleteUserDialog
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={(deleted) => {
          void client.cancelQueries({ queryKey: ["users"] });
          client.setQueryData<ManagedUser[]>(["users", locale], (current = []) =>
            current.filter((item) => item.id !== deleted.id));
          client.removeQueries({ queryKey: ["users"], predicate: (item) => item.queryKey[1] !== locale });
          void client.invalidateQueries({ queryKey: ["active-sessions"] });
          setNotice({
            kind: "key",
            key: "settings.users.notices.deleted",
            params: { name: deleted.displayName },
          });
        }}
      />
      <CredentialsDialog value={credentials} onClose={() => setCredentials(null)} />
      <Snackbar open={Boolean(noticeMessage)} autoHideDuration={4000} onClose={() => setNotice(null)} message={noticeMessage} />
    </PageContainer>
  );
}

function UserCard({ user, sessionUser, onDelete, onResetPassword, onRevokeSessions, onToggle }: {
  user: ManagedUser;
  sessionUser: SessionUser | null;
  onDelete: (user: ManagedUser) => Promise<void>;
  onResetPassword: (user: ManagedUser) => Promise<void>;
  onRevokeSessions: (user: ManagedUser) => Promise<void>;
  onToggle: (user: ManagedUser) => Promise<void>;
}) {
  const { t, formatDateTime } = useI18n();
  const { can } = usePermissions();
  const lastLoginText = user.lastLoginAt
    ? formatDateTime(user.lastLoginAt, { dateStyle: "medium", timeStyle: "short" })
    : t("settings.users.neverSignedIn");
  return (
    <Box component="article" sx={{ p: { xs: `${tokens.spacing[4]}px`, sm: `${tokens.spacing[5]}px` }, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: `${tokens.radius.xl}px` }}>
      <Stack direction="row" spacing={2} sx={{ alignItems: "flex-start", justifyContent: "space-between", minWidth: 0 }}>
        <UserIdentity user={user} sessionUser={sessionUser} />
        <UserRoleChip user={user} />
      </Stack>
      <Stack spacing={1.5} sx={{ mt: `${tokens.spacing[4]}px` }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="caption" color="text.secondary">{t("settings.users.columns.status")}</Typography>
          <UserStatus user={user} />
        </Stack>
        <Divider flexItem />
        <Stack direction="row" spacing={2} sx={{ alignItems: "flex-start", justifyContent: "space-between" }}>
          <Typography variant="caption" color="text.secondary">{t("settings.users.columns.lastLogin")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: "right" }}>{lastLoginText}</Typography>
        </Stack>
      </Stack>
      <Stack spacing={1.25} sx={{ mt: `${tokens.spacing[4]}px` }}>
        <UserRoleControl user={user} />
        {can("settings.users.manage") && canManageAccountActions(user, sessionUser, can("roles.manage")) && (
          <Stack direction="row" spacing={1} sx={{ width: "100%" }}>
            <Button size="medium" variant="outlined" onClick={() => void onResetPassword(user)} sx={{ flex: 1, minWidth: 0 }}>{t("settings.users.actions.temporaryPassword")}</Button>
            <Button size="medium" variant="outlined" onClick={() => void onRevokeSessions(user)} sx={{ flex: 1, minWidth: 0 }}>{t("settings.users.actions.revokeSessions")}</Button>
          </Stack>
        )}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="body2" color="text.secondary">{t("settings.users.accountStatus")}</Typography>
          <Switch
            checked={user.status === "ACTIVE"}
            disabled={!can("settings.users.manage") || !canToggleAccount(user, sessionUser, can("roles.manage"))}
            onChange={() => void onToggle(user)}
            slotProps={{
              input: {
                "aria-label": user.status === "ACTIVE"
                  ? t("settings.users.actions.disableAriaLabel", { name: user.displayName })
                  : t("settings.users.actions.enableAriaLabel", { name: user.displayName }),
              },
            }}
          />
        </Stack>
        {can("settings.users.manage") && canManageAccountActions(user, sessionUser, can("roles.manage")) && (
          <Button
            size="medium"
            variant="outlined"
            color="error"
            aria-label={t("settings.users.actions.deleteAriaLabel", { name: user.displayName })}
            onClick={() => void onDelete(user)}
          >
            {t("settings.users.actions.delete")}
          </Button>
        )}
      </Stack>
    </Box>
  );
}

function UserIdentity({ user, sessionUser }: { user: ManagedUser; sessionUser: SessionUser | null }) {
  const { t } = useI18n();
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
      <Avatar sx={{ flexShrink: 0, bgcolor: user.role === "OWNER" ? "primary.main" : "secondary.main" }}>{user.displayName.slice(0, 1)}</Avatar>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
          {user.id === sessionUser?.id
            ? t("settings.users.identityWithSelf", { name: user.displayName })
            : user.displayName}
        </Typography>
      </Box>
    </Stack>
  );
}

function UserRoleChip({ user }: { user: ManagedUser }) {
  const { t } = useI18n();
  return <Chip label={t(`profile.roles.${user.role}`)} color={user.role === "OWNER" ? "primary" : "default"} variant={user.role === "MEMBER" ? "outlined" : "filled"} size="small" />;
}

function UserStatus({ user }: { user: ManagedUser }) {
  const { t } = useI18n();
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center", whiteSpace: "nowrap" }}>
      <Box sx={{ width: 8, height: 8, flexShrink: 0, borderRadius: "50%", bgcolor: user.status === "ACTIVE" ? "success.main" : "text.disabled" }} />
      <Typography variant="body2">
        {user.status === "ACTIVE"
          ? (user.mustChangePassword ? t("settings.users.statuses.mustChangePassword") : t("settings.users.statuses.active"))
          : t("settings.users.statuses.disabled")}
      </Typography>
    </Stack>
  );
}

function canManageAccountActions(user: ManagedUser, sessionUser: SessionUser | null, canManageRoles = false) {
  return user.role !== "OWNER" && user.id !== sessionUser?.id && (sessionUser?.role === "OWNER" || canManageRoles || user.role === "MEMBER");
}

function canToggleAccount(user: ManagedUser, sessionUser: SessionUser | null, canManageRoles = false) {
  return canManageAccountActions(user, sessionUser, canManageRoles);
}

function CreateUserDialog({ open, allowAdmin, onClose, onCreated }: {
  open: boolean;
  allowAdmin: boolean;
  onClose: () => void;
  onCreated: (value: { user: ManagedUser; temporaryPassword: string }) => void;
}) {
  const { t } = useI18n();
  const [form] = Form.useForm<{ username: string; displayName: string; role: Exclude<UserRole, "OWNER"> }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<DialogErrorState>(null);

  useEffect(() => {
    setError(null);
    if (open) {
      form.resetFields();
    }
  }, [form, open]);

  const submit = async (values: { username: string; displayName: string; role: Exclude<UserRole, "OWNER"> }) => {
    const trimmedDisplayName = (values.displayName ?? "").trim();
    const trimmedUsername = (values.username ?? "").trim();
    if (!trimmedDisplayName) {
      setError({ kind: "key", key: "settings.users.createDialog.validation.displayNameRequired" });
      return;
    }
    if (trimmedDisplayName.length > 120) {
      setError({ kind: "key", key: "settings.users.createDialog.validation.displayNameMax" });
      return;
    }
    if (!/^[a-z0-9._-]{3,80}$/.test(trimmedUsername)) {
      setError({ kind: "key", key: "settings.users.createDialog.validation.usernamePattern" });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      onCreated(await api.createUser({ role: values.role ?? "MEMBER", username: trimmedUsername, displayName: trimmedDisplayName }));
      form.resetFields();
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.users.createDialog.failed" },
      );
    } finally {
      setLoading(false);
    }
  };
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t(error.key);
  return (
    <Dialog open={open} onClose={loading ? undefined : onClose} fullWidth maxWidth="sm">
      <Form
        form={form}
        layout="vertical"
        noValidate
        initialValues={{ username: "", displayName: "", role: "MEMBER" }}
        onFinish={(values) => void submit(values)}
        style={{ display: "flex", flexDirection: "column", maxHeight: dialogViewportMaxHeight, minHeight: 0 }}
      >
        <DialogTitle sx={{ flexShrink: 0 }}><Typography variant="h4" component="span">{t("settings.users.createDialog.title")}</Typography></DialogTitle>
        <DialogContent sx={{ minHeight: 0, overflowY: "auto" }}>
          <Stack spacing={1} sx={{ pt: 1 }}>
            <Form.Item name="displayName" label={t("profile.displayName")} required>
              <Input autoFocus />
            </Form.Item>
            <Form.Item
              name="username"
              label={t("profile.username")}
              extra={t("settings.users.createDialog.usernameHelper")}
              required
              normalize={(value: string) => value.toLowerCase().replace(/[^a-z0-9._-]/g, "")}
            >
              <Input />
            </Form.Item>
            <Form.Item name="role" label={t("settings.users.columns.role")}>
              <Select
                aria-label={t("settings.users.columns.role")}
                options={[
                  { value: "MEMBER", label: t("settings.users.createDialog.roleMemberOption") },
                  ...(allowAdmin ? [{ value: "ADMIN", label: t("settings.users.createDialog.roleAdminOption") }] : []),
                ]}
              />
            </Form.Item>
            {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ flexShrink: 0, flexWrap: "wrap", p: { xs: 2, sm: 3 } }}>
          <Button onClick={onClose} color="inherit" sx={{ width: { xs: "100%", sm: "auto" } }}>{t("common.cancel")}</Button>
          <Button type="submit" variant="contained" disabled={loading} sx={{ width: { xs: "100%", sm: "auto" } }}>
            {loading ? t("settings.users.createDialog.creating") : t("settings.users.createDialog.submit")}
          </Button>
        </DialogActions>
      </Form>
    </Dialog>
  );
}

export function CredentialsDialog({ value, onClose }: { value: { username: string; temporaryPassword: string } | null; onClose: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => { setCopied(false); setCopyError(false); }, [value]);
  const copy = async () => {
    if (!value) return;
    setCopyError(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("CLIPBOARD_UNAVAILABLE");
      await navigator.clipboard.writeText(value.temporaryPassword);
      setCopied(true);
    } catch {
      setCopyError(true);
    }
  };
  return (
    <Dialog open={Boolean(value)} onClose={onClose} fullWidth maxWidth="sm">
      <Stack sx={{ maxHeight: dialogViewportMaxHeight, minHeight: 0 }}>
        <DialogTitle sx={{ flexShrink: 0 }}><Typography variant="h4" component="span">{t("settings.users.credentialsDialog.title")}</Typography></DialogTitle>
        <DialogContent sx={{ minHeight: 0, overflowY: "auto" }}>
          <Alert severity="warning" sx={{ mb: 3 }}>{t("settings.users.credentialsDialog.warning")}</Alert>
          <Stack spacing={2}>
            <Box>
              <Typography variant="body2" color="text.secondary">{t("profile.username")}</Typography>
              <Typography sx={{ mt: 1, overflowWrap: "anywhere" }}>{value?.username}</Typography>
            </Box>
            <Form layout="vertical">
              <Form.Item label={t("settings.users.actions.temporaryPassword")} htmlFor="credentials-temp-password" style={{ marginBottom: 0 }}>
                <Input
                  id="credentials-temp-password"
                  className="bk-field-control"
                  value={value?.temporaryPassword ?? ""}
                  readOnly
                  suffix={
                    <IconButton
                      aria-label={copied ? t("settings.users.credentialsDialog.copiedAriaLabel") : t("settings.users.credentialsDialog.copyAriaLabel")}
                      onClick={() => void copy()}
                    >
                      <ContentCopyRounded />
                    </IconButton>
                  }
                />
              </Form.Item>
            </Form>
          </Stack>
          {copyError && <Alert severity="info" sx={{ mt: 3 }}>{t("settings.users.credentialsDialog.copyUnavailable")}</Alert>}
        </DialogContent>
        <DialogActions sx={{ flexShrink: 0, flexWrap: "wrap", p: { xs: 2, sm: 3 } }}>
          <Button variant="contained" onClick={onClose} sx={{ width: { xs: "100%", sm: "auto" } }}>{t("settings.users.credentialsDialog.done")}</Button>
        </DialogActions>
      </Stack>
    </Dialog>
  );
}
