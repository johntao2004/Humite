import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { statusTitle } from "../ui/status-title";
import { ApiRequestError } from "../api/errors";
import { setupStatusQueryKey } from "../auth/setup-status";
import { useAuth } from "../auth/use-auth";
import { pageWidthSx } from "../components/PageHeader";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import { Button } from "../ui/buttons";
import { Stack, Typography } from "../ui/primitives";
import { tokens } from "../theme/tokens";
import './http-error-page.css';

export interface PageFailure { status?: number; code: string; reason: string; traceId?: string }

export function pageFailure(error: unknown, locale: AppLocale = getActiveLocale()): PageFailure {
  if (error instanceof ApiRequestError) {
    return {
      status: error.status,
      code: error.code ?? `HTTP_${error.status}`,
      reason: error.message.trim() || translate(locale, "errors.httpFallback"),
      traceId: error.traceId,
    };
  }
  const fallbackReason = translate(locale, "errors.page.connectionFallbackReason");
  return {
    code: "CONNECTION_ERROR",
    reason: error instanceof Error && error.message.trim() ? error.message : fallbackReason,
  };
}

const knownStatusCodes = [400, 401, 403, 404, 405, 408, 409, 413, 415, 422, 429, 500, 502, 503, 504] as const;
type KnownHttpStatus = (typeof knownStatusCodes)[number];
const knownStatusSet = new Set<number>(knownStatusCodes);

function isKnownHttpStatus(status: number): status is KnownHttpStatus {
  return knownStatusSet.has(status);
}

/** Page-level failures retain their diagnostics until recovery. */
export function HttpErrorPage({ failure, title, actions, recovery, back, fullHeight = false, onReturnToLogin }: {
  failure: PageFailure; title?: string; actions?: ReactNode; recovery?: string; back?: ReactNode; fullHeight?: boolean;
  onReturnToLogin?: () => void;
}) {
  const { t } = useI18n();
  const requiresLogin = failure.code === "PASSWORD_CHANGE_REQUIRED";
  const label = requiresLogin
    ? t("errors.page.passwordChangeRequired")
    : failure.status
      ? isKnownHttpStatus(failure.status)
        ? t(`errors.page.statuses.${failure.status}`)
        : (failure.status >= 500 ? t("errors.page.serverErrorFallback") : t("errors.page.requestErrorFallback"))
      : t("errors.page.connectionError");
  const heading = statusTitle(title ?? label);
  return <Stack component="section" aria-label={t("errors.page.ariaLabel")} role="alert" sx={{ ...pageWidthSx,
    minHeight: fullHeight ? "100dvh" : `calc(100dvh - ${tokens.layout.navHeight}px)`,
    py: `${tokens.spacing[10]}px`, alignItems: "center", textAlign: "center", bgcolor: "background.default", color: "text.primary" }}>
    {back && <Stack sx={{ width: "100%", alignItems: "flex-start" }}>{back}</Stack>}
    <Stack sx={{ flex: 1, justifyContent: "center", width: "100%", maxWidth: tokens.layout.readingMax, alignItems: "center", gap: `${tokens.spacing[4]}px`, overflowWrap: "anywhere" }}>
      <Typography
        component="h1"
        className={failure.status ? "http-error-status" : "http-error-heading"}
        color={failure.status ? "primary.main" : undefined}
      >
        {failure.status ?? heading}
      </Typography>
      {failure.status && <Typography component="h2" className="http-error-label">{label}</Typography>}
      {failure.status && title && heading !== label && (
        <Typography className="http-error-subtitle" color="text.secondary">{heading}</Typography>
      )}
      <Typography className="http-error-reason">{t("errors.page.reasonLabel", { reason: failure.reason })}</Typography>
      <Stack className="http-error-diagnostics" spacing={1}>
        <Typography className="http-error-code">{t("errors.page.codeLabel", { code: failure.code })}</Typography>
        {failure.traceId && <Typography className="http-error-code">{t("errors.page.traceLabel", { traceId: failure.traceId })}</Typography>}
      </Stack>
      {recovery && <Typography color="text.secondary">{recovery}</Typography>}
      {requiresLogin ? <ReturnToLogin onReturned={onReturnToLogin} /> : actions && (
        <Stack direction={{ xs: "column", sm: "row" }} sx={{ width: { xs: "100%", sm: "auto" }, gap: `${tokens.spacing[3]}px` }}>{actions}</Stack>
      )}
    </Stack>
  </Stack>;
}

function ReturnToLogin({ onReturned }: { onReturned?: () => void }) {
  const { logout } = useAuth();
  const { t } = useI18n();
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const returnToLogin = async () => {
    setPending(true);
    setError("");
    try {
      await logout();
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : t("errors.page.logoutFailed"));
      setPending(false);
      return;
    }

    const authPage = matchPath("/login", pathname) || matchPath("/change-password", pathname);
    const from = authPage ? (state as { from?: string } | null)?.from : `${pathname}${search}${hash}`;
    navigate("/login", { replace: true, state: { from } });
    if (queryClient.getQueryState(setupStatusQueryKey)?.status === "error") {
      void queryClient.resetQueries({ queryKey: setupStatusQueryKey, exact: true });
    }
    onReturned?.();
  };

  return <Stack spacing={2} sx={{ alignItems: "center" }}>
    {error && <Typography role="alert" color="error.main">{error}</Typography>}
    <Button variant="contained" onClick={() => void returnToLogin()} disabled={pending}>
      {pending ? t("errors.page.returningToLogin") : t("errors.page.returnToLogin")}
    </Button>
  </Stack>;
}

export function RequestErrorPage({ error, onRetry, retrying = false, recovery, back }: { error: unknown; onRetry: () => void; retrying?: boolean; recovery?: string; back?: ReactNode }) {
  const { locale, t } = useI18n();
  return <HttpErrorPage failure={pageFailure(error, locale)} recovery={recovery} back={back}
    actions={<Button disabled={retrying} onClick={onRetry}>{retrying ? t("common.retrying") : t("common.retry")}</Button>} />;
}
