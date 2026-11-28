import type { ManualUpgradeStep } from "../../domain/types";
import { useI18n } from "../../i18n/I18nContext";
import { IconButton } from "../../ui/buttons";
import { Alert } from "../../ui/feedback";
import { TextField } from "../../ui/forms";
import { ContentCopyRounded } from "../../ui/icons";
import { Stack, Typography } from "../../ui/primitives";

export function RestrictedUpgradeGuide(props: {
  reasonCode: string | null;
  reasonMessage: string | null;
  manualSteps: ManualUpgradeStep[];
  copiedIndex: number | null;
  copyError: string;
  onCopyCommand: (index: number, command: string) => void;
  onClearCopyError: () => void;
}) {
  const {
    reasonCode,
    reasonMessage,
    manualSteps,
    copiedIndex,
    copyError,
    onCopyCommand,
    onClearCopyError,
  } = props;
  const { t } = useI18n();

  return (
    <Stack spacing={1.5}>
      <Alert severity="warning">
        <Stack spacing={0.5}>
          <strong>{t("settings.updates.restricted.title")}</strong>
          {reasonMessage && <span>{reasonMessage}</span>}
          {reasonCode && (
            <Typography variant="caption" color="text.secondary">
              {t("settings.updates.restricted.reasonCodeLabel", {
                code: reasonCode,
              })}
            </Typography>
          )}
        </Stack>
      </Alert>

      <Typography variant="subtitle2">
        {t("settings.updates.restricted.manualHeading")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t("settings.updates.restricted.manualHelper")}
      </Typography>

      {manualSteps.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("settings.updates.restricted.fallbackStepsEmpty")}
        </Typography>
      ) : (
        <Stack spacing={1.5}>
          {manualSteps.map((step, index) => (
            <Stack
              key={`${step.title}-${index}`}
              spacing={1}
              sx={{
                p: 1.5,
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
              }}
            >
              <Typography variant="subtitle2">{step.title}</Typography>
              {step.description && (
                <Typography variant="body2" color="text.secondary">
                  {step.description}
                </Typography>
              )}
              <TextField
                value={step.command}
                aria-label={step.title}
                slotProps={{
                  input: {
                    readOnly: true,
                    endAdornment: (
                      <IconButton
                        aria-label={
                          copiedIndex === index
                            ? t("settings.updates.restricted.copiedCommand")
                            : t("settings.updates.restricted.copyCommand")
                        }
                        onClick={() => onCopyCommand(index, step.command)}
                      >
                        <ContentCopyRounded />
                      </IconButton>
                    ),
                  },
                }}
              />
            </Stack>
          ))}
        </Stack>
      )}

      {copyError && (
        <Alert severity="info" onClose={onClearCopyError}>
          {copyError}
        </Alert>
      )}
    </Stack>
  );
}
