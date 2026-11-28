import { useNavigate } from "react-router-dom";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { HttpErrorPage } from "./HttpErrorPage";

export function NotFoundPage() {
  const navigate = useNavigate();
  const { t } = useI18n();
  return <HttpErrorPage failure={{ status: 404, code: "PAGE_NOT_FOUND", reason: t("errors.notFound.reason") }}
    actions={<Button variant="contained" onClick={() => navigate("/library")}>{t("errors.notFound.backToLibraryAction")}</Button>} />;
}
