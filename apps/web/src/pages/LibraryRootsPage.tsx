import { usePermissions } from "../auth/permissions";
// 展示默认书库及独立内容存储的实时状态，仅提供能力复查。
// Shows live default-library and independent content storage status with capability rechecks.
import { EmptyState } from "../ui/empty-state";
import { useState } from "react";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Card } from "@/ui/cards";
import { Button, RefreshButton } from "@/ui/buttons";
import { Chip } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { Divider } from "@/ui/feedback";
import { Stack } from "@/ui/primitives";
import { Typography } from "@/ui/primitives";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { ActionToolbar, PageContainer } from "../components/PageHeader";
import type { LibraryRoot } from "../domain/types";
import { formatDateTime } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

type RootsErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function LibraryRootsPage() {
  const { locale, t, formatNumber } = useI18n();
  const { can } = usePermissions();
  const query = useQuery({ queryKey: ["library-roots", locale], queryFn: api.listLiveLibraryRoots, refetchInterval: 60_000 });
  const contentQuery = useQuery({ queryKey: ["content-storage", locale], queryFn: api.listContentStorage, refetchInterval: 60_000 });
  const roots = query.data ?? [];
  const degraded = roots.filter((root) => !root.canRead || !root.canWrite);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RootsErrorState>(null);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? { kind: "raw", message: cause.message }
          : { kind: "fallback" },
      );
    } finally {
      setBusy(false);
    }
  }
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t("settings.roots.actionFailed");
  const degradedNames = degraded.map((root) => root.name).join(t("domain.languageListSeparator"));

  return (
    <PageContainer>
      <Stack sx={{ mb: 3 }}><ActionToolbar>
        <RefreshButton disabled={busy || !can("settings.roots.edit")} onClick={() => perform(async () => { await api.checkLibraryRoots(); await Promise.all([query.refetch(), contentQuery.refetch()]); })}>{t("settings.roots.recheck")}</RefreshButton>
      </ActionToolbar></Stack>
      {errorMessage && <Alert severity="error">{errorMessage}</Alert>}

      {degraded.length > 0 && (
        <Alert severity="warning" sx={{ mb: 3 }}>
          {t("settings.roots.degradedWarning", { names: degradedNames })}
        </Alert>
      )}

      {query.isPending ? (
        <Stack sx={{ py: 10, alignItems: "center" }}><CircularProgress /></Stack>
      ) : query.isError ? (
        <Alert severity="error">{t("settings.roots.loadError")}</Alert>
      ) : roots.length === 0 ? (
        <Stack spacing={1} sx={{ py: 12, alignItems: "center", textAlign: "center" }}>
          <EmptyState title={t("settings.roots.emptyTitle")} padded={false} />
          <Typography color="text.secondary">{t("settings.roots.emptyDescription")}</Typography>
        </Stack>
      ) : (
        <Stack spacing={2}>
          {roots.map((root) => <StorageCard key={root.id} name={t("settings.roots.bookLibraryTitle")} canRead={root.canRead} canWrite={root.canWrite} freeBytes={root.freeBytes} lastScanAt={root.lastScanAt} offline={root.status === "OFFLINE"} />)}
        </Stack>
      )}
      <Stack spacing={2} sx={{ mt: `${tokens.spacing[4]}px` }}>
        {contentQuery.isPending ? <CircularProgress /> : contentQuery.isError
          ? <Alert severity="error">{t("settings.roots.contentStorageLoadError")}<Button onClick={() => void contentQuery.refetch()}>{t("common.retry")}</Button></Alert>
          : contentQuery.data?.map(area => <StorageCard key={area.kind} name={area.kind === "VAULT" ? t("settings.roots.vaultStorageTitle") : t("settings.roots.articlesStorageTitle")} canRead={area.canRead} canWrite={area.canWrite} freeBytes={area.freeBytes} lastScanAt={area.lastScanAt} />)}
      </Stack>
    </PageContainer>
  );

  function StorageCard({ name, canRead, canWrite, freeBytes, lastScanAt, offline = false }: StorageCardProps) {
    const unavailable = offline || !canRead;
    const writable = !unavailable && canWrite;
    const statusLabel = offline
      ? t("settings.roots.statuses.offline")
      : unavailable
        ? t("settings.roots.statuses.unavailable")
        : writable
          ? t("settings.roots.statuses.writable")
          : t("settings.roots.statuses.readOnly");
    const formatSiBytes = (value: number) => {
      const options = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;
      if (value >= 1_000_000_000_000) return `${formatNumber(value / 1_000_000_000_000, options)} TB`;
      return `${formatNumber(value / 1_000_000_000, options)} GB`;
    };
    const freeSpaceText = freeBytes == null
      ? t("settings.roots.unknownSpace")
      : formatSiBytes(freeBytes);
    const lastScanText = lastScanAt
      ? formatDateTime(lastScanAt, locale, { dateStyle: "short", timeStyle: "short" })
      : t("settings.roots.neverScanned");

    return <Card>
      <Stack
        direction="row"
        data-testid="storage-card-header"
        sx={{
          px: `${tokens.spacing[4]}px`,
          py: `${tokens.spacing[3]}px`,
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.5,
        }}
      >
        <Typography variant="h5" sx={{ minWidth: 0 }}>{name}</Typography>
        <Chip
          size="small"
          color={unavailable ? "error" : writable ? "success" : "warning"}
          label={statusLabel}
          sx={{ flexShrink: 0 }}
        />
      </Stack>
      <Divider sx={{ m: 0 }} />
      <Stack
        direction="row"
        data-testid="storage-card-meta"
        sx={{
          px: `${tokens.spacing[4]}px`,
          py: "10px",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "4px 12px",
          color: "text.secondary",
        }}
      >
        <Typography variant="body2">{t("settings.roots.freeSpaceLabel")} <Box component="span" sx={{ color: "text.primary", fontWeight: 700 }}>{freeSpaceText}</Box></Typography>
        <Typography variant="body2">{t("settings.roots.lastScan", { time: lastScanText })}</Typography>
      </Stack>
    </Card>;
  }
}

type StorageCardProps = Pick<LibraryRoot, "canRead" | "canWrite" | "freeBytes" | "lastScanAt"> & { name: string; offline?: boolean };
