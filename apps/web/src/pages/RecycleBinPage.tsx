import { usePermissions } from "../auth/permissions";
// 恢复和清理均经过安全预览，永久清理仍须站点所有者权限与明确确认。
// Restore and purge use safety previews; permanent purge still requires owner authorization and confirmation.
import { useEmptyStateCopy } from "../ui/empty-state-copy";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Chip } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { Dialog } from "@/ui/overlays";
import { DialogActions } from "@/ui/overlays";
import { DialogContent } from "@/ui/overlays";
import { DialogTitle } from "@/ui/overlays";
import { Snackbar } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { Typography } from "@/ui/primitives";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { BookCatalogEmptyState } from "../components/BookCatalogEmptyState";
import { PageContainer, PageHeader } from "../components/PageHeader";
import type { FileOperationPreview, RecycleBinEntry } from "../domain/types";
import { formatDate, formatTime, toLocaleLower } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import type { TranslationParams } from "../i18n/types";
import { tokens } from "../theme/tokens";
import { DataTable, Skeleton } from "../ui/antd";
import { MobileRecordCard, MobileRecordField, useIsMobileViewport } from "../ui/ResponsiveList";

const DAY_IN_MILLISECONDS = 86_400_000;

type RecycleNoticeState =
  | { kind: "key"; key: MessageKey; params?: TranslationParams }
  | { kind: "raw"; message: string }
  | null;

export function RecycleBinPage() {
  const { locale, t } = useI18n();
  const emptyStateCopy = useEmptyStateCopy();
  const client = useQueryClient();
  const isMobile = useIsMobileViewport();
  const [searchParams] = useSearchParams();
  const query = useQuery({ queryKey: ["recycle-bin", locale], queryFn: api.listRecycleBin });
  const { can } = usePermissions();
  const [operationTarget, setOperationTarget] = useState<{ entry: RecycleBinEntry; type: "RESTORE" | "PURGE" } | null>(null);
  const [preview, setPreview] = useState<FileOperationPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<RecycleNoticeState>(null);
  const [referenceTime] = useState(() => Date.now());
  const search = useDeferredValue(toLocaleLower(searchParams.get("q")?.trim() ?? "", locale));
  const entries = useMemo(() => (query.data ?? []).filter((entry) => {
    if (!search) return true;
    return [entry.bookTitle, entry.bookAuthor, entry.originalPath, entry.format]
      .some((value) => toLocaleLower(value, locale).includes(search));
  }), [locale, query.data, search]);

  const removeLocal = (id: string) => {
    client.setQueryData<RecycleBinEntry[]>(["recycle-bin", locale], (current = []) => current.filter((entry) => entry.id !== id));
    client.removeQueries({ queryKey: ["recycle-bin"], predicate: (item) => item.queryKey[1] !== locale });
  };
  const openPreview = async (entry: RecycleBinEntry, type: "RESTORE" | "PURGE") => {
    setOperationTarget({ entry, type });
    setPreview(null);
    setBusy(true);
    try {
      setPreview(await api.previewRecycleOperation(entry, type));
    } catch (reason) {
      setNotice(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.recycle.previewError" },
      );
      setOperationTarget(null);
    } finally {
      setBusy(false);
    }
  };
  const execute = async () => {
    if (!operationTarget || !preview) return;
    setBusy(true);
    try {
      await api.executeRecycleOperation(operationTarget.entry, preview);
      removeLocal(operationTarget.entry.id);
      void client.invalidateQueries({ queryKey: ["books"] });
      setNotice({
        kind: "key",
        key: operationTarget.type === "RESTORE"
          ? "settings.recycle.restoreSubmitted"
          : "settings.recycle.purgeSubmitted",
        params: { title: operationTarget.entry.bookTitle },
      });
      setOperationTarget(null);
      setPreview(null);
    } catch (reason) {
      setNotice(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.recycle.actionError" },
      );
    } finally {
      setBusy(false);
    }
  };
  const formatDeletedDate = (value: string) => formatDate(value, locale);
  const getRemainingDays = (expiresAt: string) =>
    Math.max(0, Math.ceil((new Date(expiresAt).getTime() - referenceTime) / DAY_IN_MILLISECONDS));
  const noticeMessage =
    notice === null ? "" : notice.kind === "raw" ? notice.message : t(notice.key, notice.params);

  return (
    <PageContainer>
      <Stack spacing={2}>
        <PageHeader
          title={t("settings.recycle.title")}
          action={<Chip label={t("settings.recycle.pendingCount", { count: entries.length })} variant="outlined" />}
        />
        <Alert severity="warning">{t("settings.recycle.retentionNotice")}</Alert>

        {query.isError ? <Alert severity="error">{t("settings.recycle.loadError")}</Alert> : isMobile ? (
          query.isPending ? <Skeleton active /> : entries.length === 0 ? <BookCatalogEmptyState title={emptyStateCopy.recycleBin} /> : (
            <Stack component="section" aria-label={t("settings.recycle.listAriaLabel")} spacing={2}>
              {entries.map((entry) => {
                const days = getRemainingDays(entry.expiresAt);
                return (
                  <MobileRecordCard key={entry.id} aria-label={entry.bookTitle}>
                    <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 1.5 }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: tokens.typography.fontWeight.semibold, minWidth: 0, overflowWrap: "anywhere" }}>
                        {entry.bookTitle}
                      </Typography>
                      <Chip label={entry.format} size="small" variant="outlined" sx={{ flexShrink: 0 }} />
                    </Stack>
                    <MobileRecordField label={t("settings.recycle.columns.author")} value={entry.bookAuthor || "—"} />
                    <MobileRecordField
                      label={t("settings.recycle.columns.deletedAt")}
                      value={<Typography component="time" dateTime={entry.deletedAt} variant="body2">{formatDeletedDate(entry.deletedAt)}</Typography>}
                    />
                    <MobileRecordField
                      label={t("settings.recycle.columns.remaining")}
                      value={<Typography variant="body2" color={days < 5 ? "warning.main" : "text.secondary"}>{t("settings.recycle.remainingDays", { days })}</Typography>}
                    />
                    <Stack direction="row" sx={{ gap: `${tokens.spacing[2]}px`, flexWrap: "wrap" }}>
                      <Button
                        variant="outlined"
                        disabled={busy || !can("settings.recycle.restore")}
                        onClick={() => void openPreview(entry, "RESTORE")}
                        sx={{ flex: 1, minHeight: `${tokens.layout.touchTarget}px` }}
                      >
                        {t("settings.recycle.actions.restore")}
                      </Button>
                      {can("settings.recycle.purge") && (
                        <Button
                          color="error"
                          variant="outlined"
                          disabled={busy}
                          aria-label={t("settings.recycle.actions.purgeAriaLabel", { title: entry.bookTitle })}
                          onClick={() => void openPreview(entry, "PURGE")}
                          sx={{ flex: 1, minHeight: `${tokens.layout.touchTarget}px` }}
                        >
                          {t("settings.recycle.actions.purge")}
                        </Button>
                      )}
                    </Stack>
                  </MobileRecordCard>
                );
              })}
            </Stack>
          )
        ) : (
          <DataTable<RecycleBinEntry>
            key={search}
            aria-label={t("settings.recycle.listAriaLabel")}
            rowKey="id"
            dataSource={entries}
            loading={query.isPending}
            scroll={{ x: tokens.spacing[24] * 8 + tokens.spacing[16] }}
            locale={{ emptyText: query.isPending ? null : <BookCatalogEmptyState title={emptyStateCopy.recycleBin} /> }}
            columns={[
              { title: t("settings.recycle.columns.title"), dataIndex: "bookTitle", key: "title", render: (title: string) => <Typography variant="body2" sx={{ minWidth: `${tokens.spacing[24] * 2}px`, overflowWrap: "anywhere" }}>{title}</Typography> },
              { title: t("settings.recycle.columns.author"), dataIndex: "bookAuthor", key: "author", width: tokens.spacing[24] + tokens.spacing[6], ellipsis: true, render: (author: string) => <Typography variant="body2" noWrap title={author}>{author || "—"}</Typography> },
              { title: t("settings.recycle.columns.format"), dataIndex: "format", key: "format", width: tokens.spacing[20], render: (format: string) => <Chip label={format} size="small" variant="outlined" /> },
              { title: t("settings.recycle.columns.deletedAt"), dataIndex: "deletedAt", key: "deleted", width: tokens.spacing[24] + tokens.spacing[6], render: (value: string) => <Typography component="time" dateTime={value} variant="body2" sx={{ whiteSpace: "nowrap" }}>{formatDeletedDate(value)}</Typography> },
              { title: t("settings.recycle.columns.remaining"), key: "remaining", width: tokens.spacing[20], render: (_, entry) => {
                const days = getRemainingDays(entry.expiresAt);
                return <Typography variant="body2" color={days < 5 ? "warning.main" : "text.secondary"} sx={{ whiteSpace: "nowrap" }}>{t("settings.recycle.remainingDays", { days })}</Typography>;
              } },
              { title: t("settings.recycle.columns.actions"), key: "actions", width: tokens.spacing[24] * 2 + tokens.spacing[4], render: (_, entry) => <Stack direction="row" sx={{ gap: `${tokens.spacing[2]}px`, whiteSpace: "nowrap" }}>
                <Button variant="outlined" disabled={busy || !can("settings.recycle.restore")} onClick={() => void openPreview(entry, "RESTORE")}>{t("settings.recycle.actions.restore")}</Button>
                {can("settings.recycle.purge") && <Button color="error" variant="outlined" disabled={busy} aria-label={t("settings.recycle.actions.purgeAriaLabel", { title: entry.bookTitle })} onClick={() => void openPreview(entry, "PURGE")}>{t("settings.recycle.actions.purge")}</Button>}
              </Stack> },
            ]}
          />
        )}
      </Stack>

      <Dialog open={Boolean(operationTarget)} onClose={() => !busy && setOperationTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {operationTarget?.type === "RESTORE" ? t("settings.recycle.dialog.restoreTitle") : t("settings.recycle.dialog.purgeTitle")}
        </DialogTitle>
        <DialogContent>
          {busy && !preview ? <Stack sx={{ py: 6, alignItems: "center" }}><CircularProgress size={28} /></Stack> : preview && (
            <Stack spacing={2}>
              <Typography color="text.secondary">{t("settings.recycle.dialog.safetyNote")}</Typography>
              <Box sx={{ p: 2, bgcolor: "background.default", borderRadius: `${tokens.radius.md}px` }}><Typography variant="overline" color="text.secondary">{t("settings.recycle.dialog.sourcePath")}</Typography><Typography sx={{ overflowWrap: "anywhere" }}>{preview.sourcePath}</Typography></Box>
              {preview.targetPath && <Box sx={{ p: 2, bgcolor: "background.default", borderRadius: `${tokens.radius.md}px` }}><Typography variant="overline" color="text.secondary">{t("settings.recycle.dialog.targetPath")}</Typography><Typography sx={{ overflowWrap: "anywhere" }}>{preview.targetPath}</Typography></Box>}
              {preview.warnings.map((warning) => <Alert key={warning} severity={operationTarget?.type === "PURGE" ? "error" : "warning"}>{warning}</Alert>)}
              {preview.conflicts.map((conflict) => <Alert key={`${conflict.code}-${conflict.path}`} severity="error">{conflict.message}</Alert>)}
              <Typography variant="caption" color="text.secondary">
                {t("settings.recycle.dialog.previewExpiresAt", { time: formatTime(preview.expiresAt, locale) })}
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 3 }}>
          <Button onClick={() => setOperationTarget(null)} color="inherit" disabled={busy}>{t("common.cancel")}</Button>
          <Button variant="contained" color={operationTarget?.type === "PURGE" ? "error" : "primary"} onClick={execute} disabled={!preview || preview.conflicts.length > 0 || busy}>
            {busy ? t("settings.recycle.dialog.submitting") : operationTarget?.type === "PURGE" ? t("settings.recycle.actions.purge") : t("settings.recycle.actions.restore")}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={Boolean(noticeMessage)} autoHideDuration={4500} onClose={() => setNotice(null)} message={noticeMessage} />
    </PageContainer>
  );
}
