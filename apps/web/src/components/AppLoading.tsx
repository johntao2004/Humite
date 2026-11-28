import { useI18n } from "../i18n/I18nContext";
import { statusTitle } from "../ui/status-title";

/** Shared, truthful loading surface for app startup, auth checks and route chunks. */
export function AppLoading({ label }: { label?: string }) {
  const { t } = useI18n();
  const title = statusTitle(label ?? t("common.openingLibrary"));
  return (
    <main className="bk-app-loading" role="status" aria-label={title} aria-live="polite" aria-atomic="true" aria-busy="true">
      <span className="bk-app-loading__brand" aria-hidden="true">{t("common.appName")}</span>
      <span className="bk-app-loading__indicator" aria-hidden="true" />
      <span className="bk-app-loading__label">{title}</span>
    </main>
  );
}
