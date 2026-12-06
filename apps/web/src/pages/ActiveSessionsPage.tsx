import { usePermissions } from "../auth/permissions";
// 管理会话列表从服务端获取到期状态，界面显示不替代会话失效执行。
// Session management reads server expiry state; presentation does not perform server-side expiration.
import { EmptyState } from "../ui/empty-state";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ActiveSession } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { RevokeSessionsDialog } from "../components/RevokeSessionsDialog";
import { ActionToolbar } from "../components/PageHeader";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";
import { DataTable, Pagination, Skeleton } from "../ui/antd";
import { Button, RefreshButton } from "../ui/buttons";
import { Alert, Chip } from "../ui/feedback";
import { Box, Stack, Typography } from "../ui/primitives";
import { MobileRecordCard, MobileRecordField, useIsMobileViewport } from "../ui/ResponsiveList";
import { paginationControlProps, useTablePagination } from "../ui/table-pagination";

export function ActiveSessionsPage() {
  const { t, formatDateTime } = useI18n();
  const { can } = usePermissions();
  const { user } = useAuth();
  const client = useQueryClient();
  const isMobile = useIsMobileViewport();
  const query = useQuery({
    queryKey: ["active-sessions"],
    queryFn: api.activeSessions,
    refetchInterval: 10000,
  });
  const [target, setTarget] = useState<{ id: string; displayName: string } | null>(null);
  const canRevoke = (session: ActiveSession) =>
    can("settings.sessions.revoke")
    && session.userId !== user?.id
    && session.role !== "OWNER"
    && (user?.role === "OWNER" || can("roles.manage") || session.role === "MEMBER");
  const sessions = query.data ?? [];
  const { pagination, offset, pageSize } = useTablePagination(sessions.length);
  const mobilePagination = paginationControlProps(pagination);
  const formatSessionTime = (value: string) =>
    formatDateTime(value, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  const formatUserIdentity = (session: ActiveSession) =>
    t("settings.sessions.userWithUsername", {
      displayName: session.displayName,
      username: session.username,
    });

  return (
    <>
      <Stack sx={{ mb: 2 }}>
        <ActionToolbar>
          <RefreshButton onClick={() => void query.refetch()} disabled={query.isFetching}>
            {t("common.refresh")}
          </RefreshButton>
        </ActionToolbar>
      </Stack>
      {query.isError ? (
        <Alert severity="error">{t("settings.sessions.loadError")}</Alert>
      ) : isMobile ? (
        query.isPending ? (
          <Skeleton active />
        ) : sessions.length === 0 ? (
          <EmptyState compact title={t("settings.sessions.empty")} />
        ) : (
          <Stack spacing={2}>
            <Stack component="section" aria-label={t("settings.sessions.sectionAriaLabel")} spacing={2}>
              {sessions.slice(offset, offset + pageSize).map((s) => (
                <MobileRecordCard key={s.id} aria-label={formatUserIdentity(s)}>
                  <Stack
                    direction="row"
                    sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}
                  >
                    <Typography
                      variant="subtitle1"
                      sx={{
                        fontWeight: tokens.typography.fontWeight.semibold,
                        overflowWrap: "anywhere",
                        minWidth: 0,
                      }}
                    >
                      {formatUserIdentity(s)}
                    </Typography>
                    {s.current && <Chip label={t("settings.sessions.currentBadge")} size="small" />}
                  </Stack>
                  <MobileRecordField label={t("settings.sessions.columns.loginTime")} value={formatSessionTime(s.createdAt)} />
                  <MobileRecordField label={t("settings.sessions.columns.lastAccess")} value={formatSessionTime(s.lastAccessAt)} />
                  <MobileRecordField label={t("settings.sessions.columns.expiresAt")} value={formatSessionTime(s.expiresAt)} />
                  <MobileRecordField
                    label={t("settings.sessions.columns.status")}
                    value={s.ending ? t("settings.sessions.statusEnding") : t("settings.sessions.statusActive")}
                  />
                  {canRevoke(s) && (
                    <Button
                      fullWidth
                      disabled={s.ending}
                      onClick={() => setTarget({ id: s.userId, displayName: s.displayName })}
                      sx={{ minHeight: `${tokens.layout.touchTarget}px` }}
                    >
                      {t("settings.sessions.revokeAction")}
                    </Button>
                  )}
                </MobileRecordCard>
              ))}
            </Stack>
            <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
              <Pagination {...mobilePagination} />
            </Box>
          </Stack>
        )
      ) : (
        <DataTable<ActiveSession>
          aria-label={t("settings.sessions.sectionAriaLabel")}
          rowKey="id"
          loading={query.isPending}
          pagination={pagination}
          dataSource={sessions}
          scroll={{ x: true }}
          locale={{ emptyText: <EmptyState compact title={t("settings.sessions.empty")} /> }}
          columns={[
            {
              title: t("settings.sessions.columns.user"),
              key: "user",
              render: (_, s) => (
                <>
                  {formatUserIdentity(s)}{s.current && <Chip label={t("settings.sessions.currentBadge")} size="small" />}
                </>
              ),
            },
            { title: t("settings.sessions.columns.loginTime"), dataIndex: "createdAt", render: formatSessionTime },
            { title: t("settings.sessions.columns.lastAccess"), dataIndex: "lastAccessAt", render: formatSessionTime },
            { title: t("settings.sessions.columns.expiresAt"), dataIndex: "expiresAt", render: formatSessionTime },
            {
              title: t("settings.sessions.columns.status"),
              key: "status",
              render: (_, s) => (s.ending ? t("settings.sessions.statusEnding") : t("settings.sessions.statusActive")),
            },
            {
              title: t("settings.sessions.columns.action"),
              key: "action",
              render: (_, s) =>
                canRevoke(s) ? (
                  <Button
                    variant="outlined"
                    disabled={s.ending}
                    onClick={() => setTarget({ id: s.userId, displayName: s.displayName })}
                  >
                    {t("settings.sessions.revokeAction")}
                  </Button>
                ) : (
                  "—"
                ),
            },
          ]}
        />
      )}
      <RevokeSessionsDialog
        target={target}
        onClose={() => setTarget(null)}
        onRevoked={() => void client.invalidateQueries({ queryKey: ["active-sessions"] })}
      />
    </>
  );
}
