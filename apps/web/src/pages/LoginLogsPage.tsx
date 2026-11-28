// 按页读取登录审计结果，日志用于管理查看而不是认证判断。
// Reads login audits page by page for management review, not authentication decisions.
import { EmptyState } from "../ui/empty-state";
import { ActionToolbar } from "../components/PageHeader";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { tokens } from "../theme/tokens";
import { Alert, Chip } from "../ui/feedback";
import { RefreshButton } from "../ui/buttons";
import { DataTable, Pagination, Skeleton } from "../ui/antd";
import { Box, Stack, Typography } from "../ui/primitives";
import { MobileRecordCard, MobileRecordField, useIsMobileViewport } from "../ui/ResponsiveList";
import { paginationControlProps, useTablePaginationDefaults } from "../ui/table-pagination";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";

type Entry = Awaited<ReturnType<typeof api.listLoginLogs>>["items"][number];

export function LoginLogsPage() {
  const { t, locale, formatDateTime } = useI18n();
  const isMobile = useIsMobileViewport();
  const paginationDefaults = useTablePaginationDefaults();
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(5);
  const query = useQuery({
    queryKey: ["login-logs", page, pageSize],
    queryFn: () => api.listLoginLogs(page, pageSize),
  });
  const users = useQuery({ queryKey: ["users", locale], queryFn: api.listUsers });
  const resolveUserLabel = (entry: Entry) =>
    users.data?.find((user) => user.id === entry.actorId)?.username ?? (entry.subjectId || t("settings.loginLogs.unknownUser"));
  const formatOccurredAt = (value: string) =>
    formatDateTime(value, { dateStyle: "medium", timeStyle: "medium" });
  const handlePageChange = (p: number, size: number) => {
    setPage(size === pageSize ? p - 1 : 0);
    setPageSize(size);
  };
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;

  return (
    <>
      <Stack sx={{ mb: 2 }}>
        <ActionToolbar>
          <RefreshButton onClick={() => query.refetch()} disabled={query.isFetching}>
            {t("common.refresh")}
          </RefreshButton>
        </ActionToolbar>
      </Stack>
      {query.isError ? (
        <Alert severity="error">{t("settings.loginLogs.loadError")}</Alert>
      ) : isMobile ? (
        query.isPending ? (
          <Skeleton active />
        ) : items.length === 0 ? (
          <EmptyState compact title={t("settings.loginLogs.empty")} />
        ) : (
          <Stack spacing={2}>
            <Stack component="section" aria-label={t("settings.loginLogs.sectionAriaLabel")} spacing={2}>
              {items.map((entry) => {
                const userLabel = resolveUserLabel(entry);
                return (
                  <MobileRecordCard key={entry.id} aria-label={userLabel}>
                    <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", gap: 1.5 }}>
                      <Typography
                        variant="subtitle1"
                        sx={{
                          fontWeight: tokens.typography.fontWeight.semibold,
                          minWidth: 0,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {userLabel}
                      </Typography>
                      <Chip
                        size="small"
                        color={entry.outcome === "SUCCEEDED" ? "success" : "error"}
                        label={entry.outcome === "SUCCEEDED" ? t("settings.loginLogs.outcomes.succeeded") : t("settings.loginLogs.outcomes.failed")}
                        sx={{ flexShrink: 0 }}
                      />
                    </Stack>
                    <MobileRecordField label={t("settings.loginLogs.columns.sourceIp")} value={entry.ip || t("settings.loginLogs.ipUnrecorded")} />
                    <MobileRecordField label={t("settings.loginLogs.columns.occurredAt")} value={formatOccurredAt(entry.occurredAt)} />
                  </MobileRecordCard>
                );
              })}
            </Stack>
            {total > 0 && (
              <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                <Pagination
                  {...paginationControlProps(paginationDefaults)}
                  current={page + 1}
                  pageSize={pageSize}
                  total={total}
                  onChange={handlePageChange}
                />
              </Box>
            )}
          </Stack>
        )
      ) : (
        <DataTable<Entry>
          aria-label={t("settings.loginLogs.sectionAriaLabel")}
          rowKey="id"
          loading={query.isPending}
          dataSource={items}
          scroll={{ x: true }}
          locale={{ emptyText: <EmptyState compact title={t("settings.loginLogs.empty")} /> }}
          pagination={{ current: page + 1, pageSize, total, onChange: handlePageChange }}
          columns={[
            { title: t("settings.loginLogs.columns.user"), key: "user", render: (_, entry) => resolveUserLabel(entry) },
            {
              title: t("settings.loginLogs.columns.outcome"),
              key: "outcome",
              render: (_, entry) => (
                <Chip
                  size="small"
                  color={entry.outcome === "SUCCEEDED" ? "success" : "error"}
                  label={entry.outcome === "SUCCEEDED" ? t("settings.loginLogs.outcomes.succeeded") : t("settings.loginLogs.outcomes.failed")}
                />
              ),
            },
            { title: t("settings.loginLogs.columns.sourceIp"), dataIndex: "ip", render: (value) => value || t("settings.loginLogs.ipUnrecorded") },
            { title: t("settings.loginLogs.columns.occurredAt"), dataIndex: "occurredAt", render: formatOccurredAt },
          ]}
        />
      )}
    </>
  );
}
