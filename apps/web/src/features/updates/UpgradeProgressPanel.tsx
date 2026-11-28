import type { UpgradeJobStatus, UpgradeJobView } from "../../domain/types";
import { useI18n } from "../../i18n/I18nContext";
import { Button } from "../../ui/buttons";
import { Alert, Chip, LinearProgress } from "../../ui/feedback";
import { Stack, Typography } from "../../ui/primitives";

function upgradeStatusColor(status: UpgradeJobStatus): "success" | "warning" | "error" | "default" {
  switch (status) {
    case "SUCCEEDED":
      return "success";
    case "FAILED":
      return "error";
    case "BLOCKED":
    case "CHECKING":
    case "PULLING":
    case "APPLYING":
    case "RESTARTING":
      return "warning";
    default:
      return "default";
  }
}

export function UpgradeProgressPanel(props: {
  currentJob: UpgradeJobView;
  pollingActive: boolean;
  isPollError: boolean;
  reconnecting: boolean;
  reconnectedReady: boolean;
  reconnectTimedOut: boolean;
  canRetry: boolean;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const {
    currentJob,
    pollingActive,
    isPollError,
    reconnecting,
    reconnectedReady,
    reconnectTimedOut,
    canRetry,
    isRetrying,
    onRetry,
  } = props;
  const { t } = useI18n();

  return (
    <Stack
      spacing={1.5}
      sx={{
        p: 2,
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        bgcolor: "background.default",
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <Typography variant="subtitle2">
          {t("settings.updates.upgrade.fromTo", {
            from: currentJob.fromVersion,
            to: currentJob.targetVersion || currentJob.targetTag,
          })}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Chip
            size="small"
            color={upgradeStatusColor(currentJob.status)}
            label={t(`settings.updates.upgrade.statuses.${currentJob.status}`)}
          />
          <Typography variant="caption" color="text.secondary">
            {currentJob.progressPercent}%
          </Typography>
        </Stack>
      </Stack>

      <LinearProgress
        variant={reconnecting ? "indeterminate" : "determinate"}
        value={currentJob.progressPercent}
      />

      {(currentJob.message || currentJob.stage) && (
        <Typography variant="caption" color="text.secondary">
          {currentJob.message || currentJob.stage}
        </Typography>
      )}

      {reconnecting && (
        <Alert severity="info">{t("settings.updates.upgrade.reconnecting")}</Alert>
      )}

      {!reconnecting && !reconnectedReady && !reconnectTimedOut && pollingActive && isPollError && (
        <Alert severity="warning">{t("settings.updates.upgrade.pollError")}</Alert>
      )}

      {reconnectTimedOut && (
        <Alert severity="warning">{t("settings.updates.upgrade.reconnectTimeout")}</Alert>
      )}

      {(currentJob.status === "SUCCEEDED" || (reconnectedReady && currentJob.status !== "FAILED")) && (
        <Alert
          severity="success"
          action={
            <Button size="small" variant="contained" onClick={() => window.location.reload()}>
              {t("settings.updates.upgrade.reloadNow")}
            </Button>
          }
        >
          {reconnectedReady
            ? t("settings.updates.upgrade.reconnectedReload")
            : t("settings.updates.upgrade.succeededBanner", {
              version: currentJob.targetVersion || currentJob.targetTag,
            })}
        </Alert>
      )}

      {currentJob.status === "FAILED" && (
        <Alert
          severity="error"
          action={
            canRetry ? (
              <Button
                size="small"
                variant="outlined"
                disabled={isRetrying}
                onClick={onRetry}
              >
                {t("settings.updates.upgrade.retryUpgrade")}
              </Button>
            ) : undefined
          }
        >
          {t("settings.updates.upgrade.failedBanner", {
            message: currentJob.errorDetail || currentJob.message || currentJob.errorCode || "FAILED",
          })}
        </Alert>
      )}
    </Stack>
  );
}
