import { Link } from "react-router-dom";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { HttpErrorPage } from "./HttpErrorPage";

export type AccessDeniedReason = "AUTHENTICATION_REQUIRED" | "INSUFFICIENT_ROLE";
export function AccessDeniedPage({ reason, returnTo, hidePublicCatalog = false }: {
  reason: AccessDeniedReason;
  returnTo: string;
  hidePublicCatalog?: boolean;
}) {
  const { t } = useI18n();
  const authenticationRequired = reason === "AUTHENTICATION_REQUIRED";
  return <HttpErrorPage fullHeight={authenticationRequired}
    failure={{
      status: authenticationRequired ? 401 : 403,
      code: reason,
      reason: authenticationRequired ? t("errors.accessDenied.authRequiredReason") : t("errors.accessDenied.insufficientRoleReason"),
    }}
    actions={<>
      {authenticationRequired
        ? <Button component={Link} to="/login" state={{ from: returnTo }} variant="contained" size="large">{t("errors.accessDenied.loginAction")}</Button>
        : <Button component={Link} to="/library/all" variant="contained" size="large">{t("errors.accessDenied.returnLibraryAction")}</Button>}
      {!hidePublicCatalog && <Button component={Link} to="/library" variant="outlined" size="large">{t("errors.accessDenied.publicCatalogAction")}</Button>}
    </>} />;
}
