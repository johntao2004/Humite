import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiRequestError } from "../api/client";
import { SectionHeader } from "../components/PageHeader";
import { ReleaseNotesMarkdown } from "../components/ReleaseNotesMarkdown";
import type {
  AppLocale,
  ManualUpgradeStep,
  SystemUpdateSettingsInput,
  SystemUpdateStatusView,
} from "../domain/types";
import { RestrictedUpgradeGuide } from "../features/updates/RestrictedUpgradeGuide";
import { UpdatePolicyCard } from "../features/updates/UpdatePolicyCard";
import { UpdateStatusCard } from "../features/updates/UpdateStatusCard";
import { UpgradeProgressPanel } from "../features/updates/UpgradeProgressPanel";
import {
  invalidateActiveSystemUpdateQueries,
  useCheckSystemUpdatesMutation,
  useSaveSystemUpdateSettingsMutation,
  useSystemUpdateStatusQuery,
  useTriggerSystemUpgradeMutation,
} from "../features/updates/useSystemUpdates";
import { useUpgradeReconnect } from "../features/updates/useUpgradeReconnect";
import { getActiveLocale } from "../i18n/active-locale";
import { formatDateTime } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import { Skeleton } from "../ui/antd";
import { Button } from "../ui/buttons";
import { useConfirmation } from "../ui/confirmations";
import { Alert, Chip } from "../ui/feedback";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "../ui/overlays";
import { Box, Stack, Typography } from "../ui/primitives";
import "./settings-page.css";

interface RestrictedFallbackState {
  locale: AppLocale;
  reasonCode: string | null;
  reasonMessage: string | null;
  manualSteps: ManualUpgradeStep[];
}

function isSafeExternalUrl(url: string | null | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url));
}

function resolveRestrictedFallback(
  status: SystemUpdateStatusView,
  locale: AppLocale,
  restrictedOverride: RestrictedFallbackState | null,
) {
  const activeOverride = restrictedOverride?.locale === locale ? restrictedOverride : null;
  const blockedJob =
    status.upgradeCapability.supported && status.latestUpgrade?.status === "BLOCKED"
      ? status.latestUpgrade
      : null;
  const isRestricted =
    !status.upgradeCapability.supported || activeOverride !== null || blockedJob !== null;
  const reasonCode =
    activeOverride?.reasonCode ??
    (status.upgradeCapability.supported ? (blockedJob?.errorCode ?? null) : status.upgradeCapability.reasonCode);
  const reasonMessage =
    activeOverride?.reasonMessage ??
    (status.upgradeCapability.supported
      ? (blockedJob?.errorDetail ?? blockedJob?.message ?? null)
      : status.upgradeCapability.reasonMessage);
  const manualSteps =
    activeOverride?.manualSteps ??
    (status.upgradeCapability.supported ? (blockedJob?.manualSteps ?? []) : status.upgradeCapability.manualSteps);
  return { isRestricted, reasonCode, reasonMessage, manualSteps };
}

export function SystemUpdatesPage() {
  const { locale, t } = useI18n();
  const confirmation = useConfirmation();
  const queryClient = useQueryClient();

  const statusQuery = useSystemUpdateStatusQuery();
  const checkMutation = useCheckSystemUpdatesMutation();
  const saveSettingsMutation = useSaveSystemUpdateSettingsMutation();
  const triggerMutation = useTriggerSystemUpgradeMutation();

  const status = statusQuery.data;
  const canView = statusQuery.canView;
  const canManage = statusQuery.canManage;

  const [intervalInput, setIntervalInput] = useState("24");
  const [intervalError, setIntervalError] = useState("");
  const [policySavedNotice, setPolicySavedNotice] = useState(false);
  const [policyError, setPolicyError] = useState("");
  const [checkError, setCheckError] = useState("");
  const [upgradeStartError, setUpgradeStartError] = useState("");
  const [restrictedOverride, setRestrictedOverride] = useState<RestrictedFallbackState | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [copyError, setCopyError] = useState("");

  const upgradeInFlightRef = useRef(false);
  const confirmOpenRef = useRef(false);

  const {
    currentJob,
    currentJobActive,
    pollingActive,
    isPollError,
    reconnecting,
    reconnectedReady,
    reconnectTimedOut,
    resetReconnectState,
    markUpgradeStarted,
    syncActivePolling,
  } = useUpgradeReconnect({ canView, status, locale });

  useEffect(() => {
    if (status?.settings.checkIntervalHours !== undefined) {
      setIntervalInput(String(status.settings.checkIntervalHours));
      setIntervalError("");
    }
  }, [status?.settings.checkIntervalHours]);

  if (statusQuery.isPending) {
    return <Skeleton active paragraph={{ rows: 8 }} />;
  }

  if (statusQuery.isError || !status) {
    return <Alert severity="error">{t("settings.updates.loadError")}</Alert>;
  }

  const handleCheckNow = async () => {
    setCheckError("");
    setRestrictedOverride(null);
    try {
      await checkMutation.mutateAsync();
    } catch (reason) {
      setCheckError(
        reason instanceof Error && reason.message.trim()
          ? reason.message
          : t("settings.updates.checkFailedFallback"),
      );
    }
  };

  const handleSaveSettings = async (input: SystemUpdateSettingsInput) => {
    setPolicyError("");
    setPolicySavedNotice(false);
    try {
      await saveSettingsMutation.mutateAsync(input);
      setPolicySavedNotice(true);
    } catch (reason) {
      setPolicyError(
        reason instanceof Error && reason.message.trim()
          ? reason.message
          : t("settings.updates.saveError"),
      );
    }
  };

  const handleApplyInterval = async () => {
    const trimmed = intervalInput.trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isInteger(parsed) || parsed < 1 || parsed > 168) {
      setIntervalError(t("settings.updates.policy.intervalInvalid"));
      return;
    }
    setIntervalError("");
    await handleSaveSettings({ checkIntervalHours: parsed });
  };

  const executeUpgrade = async (targetTag: string) => {
    if (upgradeInFlightRef.current) return;
    upgradeInFlightRef.current = true;
    const requestLocale = locale;
    setUpgradeStartError("");
    setRestrictedOverride(null);
    resetReconnectState();
    try {
      await triggerMutation.mutateAsync(targetTag);
      markUpgradeStarted();
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.code === "UPGRADE_ENVIRONMENT_RESTRICTED") {
        setRestrictedOverride({
          locale: requestLocale,
          reasonCode: reason.reasonCode ?? status.upgradeCapability.reasonCode ?? "UPGRADE_ENVIRONMENT_RESTRICTED",
          reasonMessage: reason.message || status.upgradeCapability.reasonMessage,
          manualSteps:
            reason.manualSteps && reason.manualSteps.length > 0
              ? reason.manualSteps
              : status.upgradeCapability.manualSteps,
        });
        invalidateActiveSystemUpdateQueries(queryClient, getActiveLocale(), { status: true, currentUpgrade: true });
        return;
      }
      if (reason instanceof ApiRequestError && reason.code === "UPGRADE_ALREADY_IN_PROGRESS") {
        syncActivePolling();
        invalidateActiveSystemUpdateQueries(queryClient, getActiveLocale(), { status: true, currentUpgrade: true });
      } else if (reason instanceof ApiRequestError && reason.code === "UPDATE_NOT_AVAILABLE") {
        invalidateActiveSystemUpdateQueries(queryClient, getActiveLocale(), { status: true, currentUpgrade: true });
      }
      setUpgradeStartError(
        reason instanceof Error && reason.message.trim()
          ? reason.message
          : t("settings.updates.upgradeStartFailed"),
      );
    } finally {
      upgradeInFlightRef.current = false;
    }
  };

  const handleConfirmUpgrade = () => {
    if (confirmOpenRef.current || triggerMutation.isPending) return;
    const targetRelease = status.latestRelease;
    if (!targetRelease) return;
    confirmOpenRef.current = true;
    const versionLabel = targetRelease.version || targetRelease.tagName;
    confirmation.confirm(({ t: liveT }) => ({
      title: liveT("settings.updates.release.confirmTitle", { version: versionLabel }),
      content: liveT("settings.updates.release.confirmContent"),
      okText: liveT("settings.updates.release.confirmOk"),
      cancelText: liveT("settings.updates.release.confirmCancel"),
      transitionName: "",
      maskTransitionName: "",
      onOk: () => {
        confirmOpenRef.current = false;
        return executeUpgrade(targetRelease.tagName);
      },
      onCancel: () => {
        confirmOpenRef.current = false;
      },
      afterClose: () => {
        confirmOpenRef.current = false;
      },
    }));
  };

  const handleCopyCommand = async (index: number, command: string) => {
    setCopyError("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("CLIPBOARD_UNAVAILABLE");
      await navigator.clipboard.writeText(command);
      setCopiedIndex(index);
    } catch {
      setCopyError(t("settings.updates.restricted.copyUnavailable"));
    }
  };

  const release = status.latestRelease;
  const safeReleaseUrl = isSafeExternalUrl(release?.htmlUrl) ? release.htmlUrl : null;
  const { isRestricted, reasonCode, reasonMessage, manualSteps } =
    resolveRestrictedFallback(status, locale, restrictedOverride);
  const showProgressPanel = Boolean(
    currentJob
    && (currentJobActive
      || reconnecting
      || reconnectedReady
      || reconnectTimedOut
      || currentJob.status === "SUCCEEDED"
      || currentJob.status === "FAILED"),
  );

  return (
    <Stack className="bk-settings-stack">
      {!canManage && (
        <Alert severity="info">{t("settings.updates.permissionReadOnly")}</Alert>
      )}

      <UpdateStatusCard
        status={status}
        canManage={canManage}
        currentJobActive={currentJobActive}
        reconnecting={reconnecting}
        isChecking={checkMutation.isPending}
        checkError={checkError}
        onClearCheckError={() => setCheckError("")}
        onCheckNow={() => void handleCheckNow()}
      />

      <UpdatePolicyCard
        settings={status.settings}
        canManage={canManage}
        isSaving={saveSettingsMutation.isPending}
        intervalInput={intervalInput}
        intervalError={intervalError}
        policySavedNotice={policySavedNotice}
        policyError={policyError}
        onIntervalChange={(value) => {
          setIntervalInput(value);
          if (intervalError) setIntervalError("");
        }}
        onApplyInterval={() => void handleApplyInterval()}
        onSaveSettings={(input) => void handleSaveSettings(input)}
        onClearSavedNotice={() => setPolicySavedNotice(false)}
        onClearPolicyError={() => setPolicyError("")}
      />

      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.updates.release.cardTitle")} />

        {showProgressPanel && currentJob && (
          <UpgradeProgressPanel
            currentJob={currentJob}
            pollingActive={pollingActive}
            isPollError={isPollError}
            reconnecting={reconnecting}
            reconnectedReady={reconnectedReady}
            reconnectTimedOut={reconnectTimedOut}
            canRetry={Boolean(canManage && status.updateAvailable && release)}
            isRetrying={!canManage || triggerMutation.isPending}
            onRetry={() => {
              if (release) void executeUpgrade(release.tagName);
            }}
          />
        )}

        {!status.updateAvailable || !release ? (
          <Alert severity="success">{t("settings.updates.release.upToDateHint")}</Alert>
        ) : (
          <Stack spacing={2}>
            <div className="bk-settings-field-grid">
              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  {t("settings.updates.release.targetVersion")}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <Typography variant="subtitle1" component="span">
                    {release.version || release.tagName}
                  </Typography>
                  <Chip size="small" variant="outlined" label={release.tagName} />
                  {release.prerelease && (
                    <Chip
                      size="small"
                      color="warning"
                      label={t("settings.updates.banner.prereleaseTag")}
                    />
                  )}
                </Stack>
              </Stack>

              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  {t("settings.updates.release.publishedAt")}
                </Typography>
                <Typography variant="body2">
                  {release.publishedAt ? formatDateTime(release.publishedAt, locale) : "-"}
                </Typography>
              </Stack>

              {release.name && (
                <Stack spacing={0.5} className="bk-settings-field-full">
                  <Typography variant="caption" color="text.secondary">
                    {t("settings.updates.release.releaseTitle")}
                  </Typography>
                  <Typography variant="body2">{release.name}</Typography>
                </Stack>
              )}
            </div>

            <Box
              sx={{
                p: 2,
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
                maxHeight: 320,
                overflowY: "auto",
                bgcolor: "background.default",
              }}
            >
              <ReleaseNotesMarkdown markdown={release.body ?? ""} />
            </Box>

            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Button size="small" variant="outlined" onClick={() => setNotesOpen(true)}>
                {t("settings.updates.release.viewNotes")}
              </Button>
              {safeReleaseUrl && (
                <Button
                  size="small"
                  variant="outlined"
                  component="a"
                  href={safeReleaseUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {t("settings.updates.release.openOnGitHub")}
                </Button>
              )}
              {!isRestricted && !currentJobActive && !reconnecting && (
                <Button
                  variant="contained"
                  disabled={!canManage || triggerMutation.isPending}
                  onClick={handleConfirmUpgrade}
                >
                  {triggerMutation.isPending
                    ? t("settings.updates.release.upgrading")
                    : t("settings.updates.release.upgradeNow")}
                </Button>
              )}
            </Stack>

            {upgradeStartError && (
              <Alert severity="error" onClose={() => setUpgradeStartError("")}>
                {upgradeStartError}
              </Alert>
            )}

            {isRestricted && (
              <RestrictedUpgradeGuide
                reasonCode={reasonCode}
                reasonMessage={reasonMessage}
                manualSteps={manualSteps}
                copiedIndex={copiedIndex}
                copyError={copyError}
                onCopyCommand={(index, command) => void handleCopyCommand(index, command)}
                onClearCopyError={() => setCopyError("")}
              />
            )}
          </Stack>
        )}
      </Stack>

      {release && (
        <Dialog open={notesOpen} onClose={() => setNotesOpen(false)} fullWidth maxWidth="md">
          <DialogTitle>
            {t("settings.updates.releaseNotes.title", { tag: release.name || release.tagName })}
          </DialogTitle>
          <DialogContent dividers sx={{ p: { xs: 2, sm: 3 } }}>
            <ReleaseNotesMarkdown markdown={release.body ?? ""} />
          </DialogContent>
          <DialogActions sx={{ p: { xs: 2, sm: 3 } }}>
            <Button variant="outlined" onClick={() => setNotesOpen(false)}>
              {t("common.close")}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}
