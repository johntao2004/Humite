// 轮询显示后台文件任务阶段与结果，排队或执行中状态不当作完成。
// Polls background file-operation stages/results without treating queued or running work as complete.
import { EmptyState } from "../ui/empty-state";
import { Alert, Chip } from "../ui/feedback";
import { RefreshButton } from "../ui/buttons";
import { Box, Stack, Typography } from "../ui/primitives";
import { DataTable, Pagination, Skeleton } from "../ui/antd";
import { MobileRecordCard, MobileRecordField, useIsMobileViewport } from "../ui/ResponsiveList";
import { paginationControlProps, useTablePaginationDefaults } from "../ui/table-pagination";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { ActionToolbar, PageContainer } from "../components/PageHeader";
import type { FileTaskHistoryItem, FileTaskHistoryStatus, FileOperationType } from "../domain/types";
import { formatDateTime } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import { tokens } from "../theme/tokens";

const operationLabelKeys: Record<FileOperationType, MessageKey> = {
  RENAME: "settings.fileOperations.operations.RENAME",
  MOVE: "settings.fileOperations.operations.MOVE",
  TRASH: "settings.fileOperations.operations.TRASH",
  RESTORE: "settings.fileOperations.operations.RESTORE",
  WRITE_METADATA: "settings.fileOperations.operations.WRITE_METADATA",
  PURGE: "settings.fileOperations.operations.PURGE",
};

const statusMeta: Record<FileTaskHistoryStatus, { labelKey: MessageKey; color: "default" | "success" | "warning" | "error" }> = {
  PLANNED: { labelKey: "settings.fileOperations.statuses.PLANNED", color: "default" },
  RUNNING: { labelKey: "settings.fileOperations.statuses.RUNNING", color: "warning" },
  SUCCEEDED: { labelKey: "settings.fileOperations.statuses.SUCCEEDED", color: "success" },
  FAILED: { labelKey: "settings.fileOperations.statuses.FAILED", color: "error" },
  ROLLED_BACK: { labelKey: "settings.fileOperations.statuses.ROLLED_BACK", color: "warning" },
  RECEIVING: { labelKey: "settings.fileOperations.statuses.RECEIVING", color: "warning" },
  INSPECTING: { labelKey: "settings.fileOperations.statuses.INSPECTING", color: "warning" },
  ENRICHING: { labelKey: "settings.fileOperations.statuses.ENRICHING", color: "warning" },
  READY_FOR_REVIEW: { labelKey: "settings.fileOperations.statuses.READY_FOR_REVIEW", color: "default" },
  COMMITTING: { labelKey: "settings.fileOperations.statuses.COMMITTING", color: "warning" },
  DUPLICATE: { labelKey: "settings.fileOperations.statuses.DUPLICATE", color: "default" },
  CANCELLED: { labelKey: "settings.fileOperations.statuses.CANCELLED", color: "default" },
  EXPIRED: { labelKey: "settings.fileOperations.statuses.EXPIRED", color: "default" },
};

const runningStageLabelKeys: Record<string, MessageKey> = {
  ATOMIC_MOVE: "settings.fileOperations.stages.ATOMIC_MOVE",
  CHECKING_SPACE: "settings.fileOperations.stages.CHECKING_SPACE",
  COPYING: "settings.fileOperations.stages.COPYING",
  VERIFYING_SHA256: "settings.fileOperations.stages.VERIFYING_SHA256",
  FINALIZING_TARGET: "settings.fileOperations.stages.FINALIZING_TARGET",
  TRASHING_SOURCE: "settings.fileOperations.stages.TRASHING_SOURCE",
  ATOMIC_TRASH: "settings.fileOperations.stages.ATOMIC_TRASH",
  PREPARING_OVERWRITE: "settings.fileOperations.stages.PREPARING_OVERWRITE",
};

export function FileOperationsPage() {
  const { locale, t } = useI18n();
  const isMobile = useIsMobileViewport();
  const paginationDefaults = useTablePaginationDefaults();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const query = useQuery({ queryKey: ["file-task-history", page, pageSize], queryFn: () => api.listFileTaskHistoryPage(page - 1, pageSize), placeholderData: keepPreviousData, refetchInterval: 5000 });
  useEffect(() => {
    if (query.data && !query.isPlaceholderData) {
      const last = Math.max(1, Math.ceil(query.data.total / pageSize));
      if (page > last) setPage(last);
    }
  }, [page, pageSize, query.data, query.isPlaceholderData]);
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const formatCreatedAt = (createdAt: string) =>
    formatDateTime(createdAt, locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const getTaskLabel = (operation: FileTaskHistoryItem) =>
    operation.type === "BOOK_UPLOAD"
      ? t("settings.fileOperations.uploadBook")
      : operation.action
        ? t(operationLabelKeys[operation.action])
        : t("settings.fileOperations.defaultTask");
  const renderStatus = (operation: FileTaskHistoryItem, align: "flex-start" | "flex-end") => (
    <Stack spacing={1} sx={{ alignItems: align }}>
      <Chip size="small" variant="outlined" color={statusMeta[operation.status].color} label={t(statusMeta[operation.status].labelKey)} />
      {operation.status === "RUNNING" && operation.stage && (
        <Typography variant="caption" color="text.secondary">
          {t(runningStageLabelKeys[operation.stage] ?? "settings.fileOperations.stages.DEFAULT")}
        </Typography>
      )}
    </Stack>
  );
  const handlePageChange = (next: number, size: number) => {
    setPage(size === pageSize ? next : 1);
    setPageSize(size);
  };
  return <PageContainer>
    <Stack sx={{ mb: 2 }}><ActionToolbar><RefreshButton onClick={() => query.refetch()} disabled={query.isFetching}>{t("common.refresh")}</RefreshButton></ActionToolbar></Stack>
    {query.isError ? <Alert severity="error">{t("settings.fileOperations.loadError")}</Alert> : isMobile ? (
      items.length === 0 && query.isPending ? <Skeleton active /> : items.length === 0 ? (
        <Stack spacing={1}>
          <EmptyState title={t("settings.fileOperations.emptyTitle")} padded={false} />
          <Typography color="text.secondary" sx={{ textAlign: "center" }}>{t("settings.fileOperations.emptyDescription")}</Typography>
        </Stack>
      ) : (
        <Stack spacing={2}>
          <Stack component="section" aria-label={t("settings.fileOperations.listAriaLabel")} spacing={2}>
            {items.map((operation) => (
              <MobileRecordCard key={`${operation.type}:${operation.id}`} aria-label={`${getTaskLabel(operation)} ${operation.title}`}>
                <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 1.5 }}>
                  <Typography sx={{ fontWeight: tokens.typography.fontWeight.semibold, minWidth: 0, overflowWrap: "anywhere" }}>
                    {getTaskLabel(operation)}
                  </Typography>
                  <Box sx={{ flexShrink: 0 }}>{renderStatus(operation, "flex-end")}</Box>
                </Stack>
                <MobileRecordField label={t("settings.fileOperations.columns.book")} value={operation.title} />
                <MobileRecordField label={t("settings.fileOperations.columns.time")} value={formatCreatedAt(operation.createdAt)} />
              </MobileRecordCard>
            ))}
          </Stack>
          {total > 0 && (
            <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
              <Pagination
                {...paginationControlProps(paginationDefaults)}
                current={page}
                pageSize={pageSize}
                total={total}
                disabled={query.isFetching}
                onChange={handlePageChange}
              />
            </Box>
          )}
        </Stack>
      )
    ) : <DataTable<FileTaskHistoryItem>
      aria-label={t("settings.fileOperations.listAriaLabel")} rowKey={(record) => `${record.type}:${record.id}`} loading={query.isFetching} dataSource={items}
      scroll={{ x: tokens.layout.touchTarget * 16 }}
      locale={{ emptyText: <Stack spacing={1}><EmptyState title={t("settings.fileOperations.emptyTitle")} padded={false} /><Typography color="text.secondary">{t("settings.fileOperations.emptyDescription")}</Typography></Stack> }}
      pagination={{ current: page, pageSize, total, disabled: query.isFetching, onChange: handlePageChange }}
      columns={[
        { title: t("settings.fileOperations.columns.task"), key: "type", render: (_, operation) => <Typography sx={{ fontWeight: tokens.typography.fontWeight.semibold }}>{getTaskLabel(operation)}</Typography> },
        { title: t("settings.fileOperations.columns.book"), key: "book", render: (_, operation) => <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{operation.title}</Typography> },
        { title: t("settings.fileOperations.columns.status"), key: "status", render: (_, operation) => renderStatus(operation, "flex-start") },
        { title: t("settings.fileOperations.columns.time"), key: "time", align: "right", render: (_, operation) => <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>{formatCreatedAt(operation.createdAt)}</Typography> },
      ]} />}
  </PageContainer>;
}
