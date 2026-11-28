import type { ChangeEvent } from "react";
import { SectionHeader } from "../../components/PageHeader";
import type { SystemUpdateSettingsInput, UpdateChannel, UpdateSettingsView } from "../../domain/types";
import { useI18n } from "../../i18n/I18nContext";
import { Button } from "../../ui/buttons";
import { Alert } from "../../ui/feedback";
import { Select, Switch, TextField } from "../../ui/forms";
import { Box, FormControl, InputLabel, MenuItem, Stack, Typography } from "../../ui/primitives";

export function UpdatePolicyCard(props: {
  settings: UpdateSettingsView;
  canManage: boolean;
  isSaving: boolean;
  intervalInput: string;
  intervalError: string;
  policySavedNotice: boolean;
  policyError: string;
  onIntervalChange: (value: string) => void;
  onApplyInterval: () => void;
  onSaveSettings: (input: SystemUpdateSettingsInput) => void;
  onClearSavedNotice: () => void;
  onClearPolicyError: () => void;
}) {
  const {
    settings,
    canManage,
    isSaving,
    intervalInput,
    intervalError,
    policySavedNotice,
    policyError,
    onIntervalChange,
    onApplyInterval,
    onSaveSettings,
    onClearSavedNotice,
    onClearPolicyError,
  } = props;
  const { t } = useI18n();

  return (
    <Stack className="bk-settings-card" spacing={2}>
      <SectionHeader title={t("settings.updates.policy.cardTitle")} />

      <div className="bk-settings-field-grid">
        <FormControl fullWidth>
          <InputLabel id="system-update-channel-label">
            {t("settings.updates.policy.channelLabel")}
          </InputLabel>
          <Select
            labelId="system-update-channel-label"
            label={t("settings.updates.policy.channelLabel")}
            value={settings.channel}
            disabled={!canManage || isSaving}
            onChange={(event: { target: { value: string } }) =>
              onSaveSettings({ channel: event.target.value as UpdateChannel })
            }
          >
            <MenuItem value="STABLE">{t("settings.updates.policy.channels.STABLE")}</MenuItem>
            <MenuItem value="PRERELEASE">{t("settings.updates.policy.channels.PRERELEASE")}</MenuItem>
          </Select>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
            {t("settings.updates.policy.channelHelper")}
          </Typography>
        </FormControl>

        <Stack spacing={1}>
          <TextField
            type="number"
            label={t("settings.updates.policy.intervalLabel")}
            value={intervalInput}
            disabled={!canManage || isSaving}
            error={Boolean(intervalError)}
            helperText={intervalError || t("settings.updates.policy.intervalHelper")}
            onChange={(event: ChangeEvent<HTMLInputElement>) => onIntervalChange(event.target.value)}
            slotProps={{
              htmlInput: { min: 1, max: 168, step: 1 },
            }}
          />
          <Box sx={{ display: "flex", justifyContent: "flex-start" }}>
            <Button
              size="small"
              variant="outlined"
              disabled={
                !canManage
                || isSaving
                || intervalInput.trim() === String(settings.checkIntervalHours)
              }
              onClick={onApplyInterval}
            >
              {t("settings.updates.policy.intervalApply")}
            </Button>
          </Box>
        </Stack>
      </div>

      <div className="bk-settings-toggle-list">
        <div className="bk-settings-toggle-row">
          <Stack spacing={0.25} sx={{ minWidth: 0 }}>
            <Typography sx={{ minWidth: 0 }}>
              {t("settings.updates.policy.autoCheckLabel")}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("settings.updates.policy.autoCheckHelper")}
            </Typography>
          </Stack>
          <Switch
            checked={settings.autoCheckEnabled}
            disabled={!canManage || isSaving}
            sx={{ flexShrink: 0 }}
            slotProps={{ input: { "aria-label": t("settings.updates.policy.autoCheckLabel") } }}
            onChange={(_, checked) => onSaveSettings({ autoCheckEnabled: checked })}
          />
        </div>
      </div>

      {policySavedNotice && (
        <Alert severity="success" onClose={onClearSavedNotice}>
          {t("settings.updates.policy.savedNotice")}
        </Alert>
      )}

      {policyError && (
        <Alert severity="error" onClose={onClearPolicyError}>
          {policyError}
        </Alert>
      )}
    </Stack>
  );
}
