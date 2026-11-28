import { useI18n } from "../../i18n/I18nContext";
import { Button } from "../../ui/buttons";
import { DialogActions } from "../../ui/overlays";

export function AiResultActions({ onRegenerate, regenerateLabel, regenerateDisabled, initialGeneration = false, onApply, applyLabel, applyDisabled }: {
  onRegenerate: () => void;
  regenerateLabel: string;
  regenerateDisabled?: boolean;
  initialGeneration?: boolean;
  onApply?: () => void;
  applyLabel?: string;
  applyDisabled?: boolean;
}) {
  const { t } = useI18n();
  return <DialogActions>
    <Button variant={initialGeneration ? "contained" : "outlined"} disabled={regenerateDisabled} onClick={onRegenerate}>{regenerateLabel}</Button>
    {onApply && <Button variant="contained" disabled={applyDisabled} onClick={onApply}>{applyLabel ?? t("ai.resultActions.apply")}</Button>}
  </DialogActions>;
}
