import { SectionHeader } from "../../components/PageHeader";
import type { SystemUpdateStatusView, UpdateCheckStatus } from "../../domain/types";
import { formatDateTime } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import { RefreshButton } from "../../ui/buttons";
import { Alert, Chip } from "../../ui/feedback";
import { Stack, Typography } from "../../ui/primitives";

function checkStatusColor(status: UpdateCheckStatus): "success" | "warning" | "error" | "default" {
  switch (status) {
    case "UP_TO_DATE":
      return "success";
    case "UPDATE_AVAILABLE":
      return "warning";
    case "RATE_LIMITED":
      return "default";
    case "TIMEOUT":
    case "UNAVAILABLE":
    case "INVALID_RESPONSE":
      return "error";
    default:
      return "default";
  }
}

export function UpdateStatusCard(props: {
  status: SystemUpdateStatusView;
  canManage: boolean;
  currentJobActive: boolean;
  reconnecting: boolean;
  isChecking: boolean;
  checkError: string;
  onClearCheckError: () => void;
  onCheckNow: () => void;
}) {
  const {
    status,
    canManage,
    currentJobActive,
    reconnecting,
    isChecking,
    checkError,
    onClearCheckError,
    onCheckNow,
  } = props;
  const { locale, t } = useI18n();

  const checkStatus = status.checkState.status;
  const showCheckWarning = checkStatus === "RATE_LIMITED";
  const showCheckError =
    checkStatus === "TIMEOUT" || checkStatus === "UNAVAILABLE" || checkStatus === "INVALID_RESPONSE";
  const runtimeLabel =
    status.upgradeCapability.runtime === "DOCKER"
      ? t("settings.updates.status.runtimeDocker")
      : t("settings.updates.status.runtimeLocal");

  return (
    <Stack className="bk-settings-card" spacing={2}>
      <SectionHeader
        title={t("settings.updates.status.cardTitle")}
        action={
          <RefreshButton
            disabled={!canManage || isChecking || currentJobActive || reconnecting}
            onClick={onCheckNow}
          >
            {isChecking
              ? t("settings.updates.status.checking")
              : t("settings.updates.status.checkNow")}
          </RefreshButton>
        }
      />

      <div className="bk-settings-field-grid">
        <Stack spacing={0.5}>
          <Typography variant="caption" color="text.secondary">
            {t("settings.updates.status.currentVersion")}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Typography variant="subtitle1" component="span">
              {status.currentVersion}
            </Typography>
            <Chip
              size="small"
              color={checkStatusColor(checkStatus)}
              label={t(`settings.updates.status.checkStatuses.${checkStatus}`)}
            />
          </Stack>
        </Stack>

        <Stack spacing={0.5}>
          <Typography variant="caption" color="text.secondary">
            {t("settings.updates.status.runtimeLabel")}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Chip size="small" variant="outlined" label={runtimeLabel} />
            <Chip size="small" variant="outlined" label={status.upgradeCapability.mode} />
          </Stack>
        </Stack>

        <Stack spacing={0.5} className="bk-settings-field-full">
          <Typography variant="caption" color="text.secondary">
            {t("settings.updates.status.lastCheckedAt")}
          </Typography>
          <Typography variant="body2">
            {status.checkState.lastCheckedAt
              ? formatDateTime(status.checkState.lastCheckedAt, locale)
              : t("settings.updates.status.neverChecked")}
          </Typography>
        </Stack>
      </div>

      {(showCheckWarning || showCheckError) && (
        <Alert severity={showCheckWarning ? "info" : "error"}>
          <Stack spacing={0.5}>
            <span>
              {status.checkState.errorDetail ||
                t(`settings.updates.status.checkStatuses.${checkStatus}`)}
            </span>
            {showCheckError && status.checkState.errorCode && (
              <Typography variant="caption" color="text.secondary">
                {t("settings.updates.status.errorCodeLabel", {
                  code: status.checkState.errorCode,
                })}
              </Typography>
            )}
            {status.checkState.rateLimitResetAt && (
              <Typography variant="caption" color="text.secondary">
                {t("settings.updates.status.rateLimitResetAt", {
                  time: formatDateTime(status.checkState.rateLimitResetAt, locale),
                })}
              </Typography>
            )}
          </Stack>
        </Alert>
      )}

      {checkError && (
        <Alert severity="error" onClose={onClearCheckError}>
          {checkError}
        </Alert>
      )}
    </Stack>
  );
}
