import { useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";
import { FormControl, MenuItem } from "../ui/primitives";
import { Select } from "../ui/forms";
import { tokens } from "../theme/tokens";
import { PageHeader } from "./PageHeader";

// Public and signed-in catalogs share one entry and header without sharing private data.
export function LibraryPageHeader() {
  const { t } = useI18n();
  return <PageHeader title={t("catalog.header.title")} />;
}

export function LibraryScopeFilter() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  if (!user) return null;
  return <FormControl sx={{ minWidth: tokens.spacing[20] * 2, flex: { xs: "1 1 0", sm: "0 0 auto" } }}>
    <Select label={t("catalog.header.scopeLabel")} value={params.get("scope") === "public" ? "public" : "all"} onChange={(event: { target: { value: string } }) => {
      setParams(previous => {
        const next = new URLSearchParams(previous);
        if (event.target.value === "public") next.set("scope", "public");
        else next.delete("scope");
        return next;
      });
    }}>
      <MenuItem value="all">{t("catalog.header.scopeAll")}</MenuItem>
      <MenuItem value="public">{t("catalog.header.scopePublic")}</MenuItem>
    </Select>
  </FormControl>;
}
