import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { Button } from "../../ui/buttons";
import { _AntAlert } from "../../ui/antd";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "../../ui/overlays";
import { Stack } from "../../ui/primitives";
import type { AiServiceAvailability } from "../../domain/types";
import { useI18n } from "../../i18n/I18nContext";

type Notice =
  | { kind: "disabled" }
  | { kind: "unconfigured" }
  | { kind: "provider-disabled" }
  | { kind: "unavailable" }
  | { kind: "status-error" };

function isAvailability(value: AiServiceAvailability | null | undefined): value is AiServiceAvailability {
  return Boolean(value && typeof value.enabled === "boolean"
    && typeof value.hasConfiguredProvider === "boolean" && typeof value.hasEnabledProvider === "boolean");
}

function isAiUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return error.code === "AI_UNAVAILABLE" || error.code === "AI_PROVIDER_UNAVAILABLE";
}

/** Checks readiness before an AI action and shares the same permission-aware explanation across entry points. */
export function useAiAvailability(canConfigure: boolean) {
  const { t } = useI18n();
  const [notice, setNotice] = useState<Notice | null>(null);
  const checking = useRef(false);
  const continueAction = useRef<(() => void) | null>(null);

  const requireAiAvailable = useCallback(async (onReady: () => void): Promise<boolean> => {
    if (checking.current) return false;
    checking.current = true;
    continueAction.current = onReady;
    let status: AiServiceAvailability;
    try {
      const response = await api.getAiServiceAvailability();
      if (!isAvailability(response)) throw new Error(t("ai.availability.unrecognizedStatus"));
      status = response;
    } catch {
      setNotice({ kind: "status-error" });
      return false;
    } finally {
      checking.current = false;
    }

    if (!status.hasConfiguredProvider) setNotice({ kind: "unconfigured" });
    else if (!status.enabled) setNotice({ kind: "disabled" });
    else if (!status.hasEnabledProvider) setNotice({ kind: "provider-disabled" });
    else {
      setNotice(null);
      continueAction.current = null;
      onReady();
      return true;
    }
    continueAction.current = null;
    return false;
  }, [t]);

  const presentAiUnavailableError = useCallback((error: unknown): boolean => {
    if (!isAiUnavailableError(error)) return false;
    setNotice({ kind: "unavailable" });
    return true;
  }, []);

  const retry = useCallback(() => {
    const action = continueAction.current;
    if (action) void requireAiAvailable(action);
  }, [requireAiAvailable]);

  const close = useCallback(() => setNotice(null), []);
  const dialog = <AiAvailabilityDialog notice={notice} canConfigure={canConfigure} onRetry={retry} onClose={close} />;
  return { requireAiAvailable, presentAiUnavailableError, dialog };
}

function AiAvailabilityDialog({ notice, canConfigure, onRetry, onClose }: {
  notice: Notice | null;
  canConfigure: boolean;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  if (!notice) return null;
  const statusError = notice.kind === "status-error";
  const key = statusError ? "statusError"
    : notice.kind === "provider-disabled" ? "providerDisabled"
      : notice.kind;
  const title = t(`ai.availability.titles.${key}`);
  const description = t(`ai.availability.descriptions.${key}`);
  return <Dialog open fullWidth maxWidth="xs" onClose={onClose}>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      <_AntAlert type={statusError ? "error" : "warning"} showIcon description={description} />
      {!statusError && (canConfigure
        ? <span>{t("ai.availability.adminHint")}</span>
        : <span>{t("ai.availability.memberHint")}</span>)}
    </Stack></DialogContent>
    <DialogActions>
      {statusError
        ? <Button variant="contained" onClick={onRetry}>{t("ai.availability.retryCheck")}</Button>
        : canConfigure && <Button component={Link} to="/settings#services/ai" variant="contained" onClick={onClose}>{t("ai.availability.goToSettings")}</Button>}
    </DialogActions>
  </Dialog>;
}
