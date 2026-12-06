// 站点所有者编辑站点个性化配置，自动保存结果通过公共设置查询刷新消费方。
// Owner site-personalization edits auto-save and refresh consumers through the shared settings query.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SiteSettings } from "../api/client";
import { usePermissions } from "../auth/permissions";
import { SectionHeader } from "../components/PageHeader";
import type { AppLocale } from "../domain/types";
import { useAutoSaveForm } from "../hooks/useAutoSaveForm";
import { AutoSaveError } from "../hooks/useAutoSaveForm";
import { useI18n } from "../i18n/I18nContext";
import { normalizeAppLocale } from "../i18n/locale-resolution";
import type { MessageKey } from "../i18n/messages";
import { DEFAULT_LOCALE, type TranslationParams } from "../i18n/types";
import { Alert } from "../ui/feedback";
import { TextField, Switch, Select } from "../ui/forms";
import { FormControl, InputLabel, MenuItem, Stack, Typography } from "../ui/primitives";
import { Skeleton } from "../ui/antd";
import "./settings-page.css";

function validateSiteSettings(
  form: SiteSettings,
  t: (key: MessageKey, params?: TranslationParams) => string,
): string {
  if (!form.name.trim()) return t("settings.site.validation.nameRequired");
  if (form.defaultLanguage !== "zh-CN" && form.defaultLanguage !== "en") {
    return t("settings.site.validation.invalidDefaultLanguage");
  }
  const url = form.publicUrl.trim();
  if (url) {
    try {
      const parsed = new URL(url);
      const validScheme = parsed.protocol === "https:" || parsed.protocol === "http:";
      if (!validScheme || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "" && parsed.pathname !== "/")) {
        return t("settings.site.validation.invalidPublicUrl");
      }
    } catch {
      return t("settings.site.validation.invalidPublicUrl");
    }
  }
  const email = form.contactEmail.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return t("settings.site.validation.invalidContactEmail");
  }
  return "";
}

export function SiteSettingsPage() {
  const { can } = usePermissions();
  const { t } = useI18n();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["site-settings"], queryFn: ({ signal }) => api.siteSettings(signal) });
  if (query.isPending) return <Skeleton active />;
  if (query.isError || !query.data) return <Alert severity="error">{t("settings.site.loadError")}</Alert>;
  const initial: SiteSettings = {
    ...query.data,
    defaultLanguage: normalizeAppLocale(query.data.defaultLanguage) ?? DEFAULT_LOCALE,
  };
  return (
    <SiteSettingsForm
      initial={initial}
      canEdit={can("settings.site.edit")}
      onSaved={(result) => client.setQueryData(["site-settings"], result)}
    />
  );
}

function SiteSettingsForm({ initial, canEdit, onSaved }: {
  initial: SiteSettings;
  canEdit: boolean;
  onSaved: (result: SiteSettings) => void;
}) {
  const { t } = useI18n();
  const { form, error, statusNode, update, handleBlur } = useAutoSaveForm({
    initial,
    canEdit,
    validate: (current) => validateSiteSettings(current, t),
    save: api.saveSiteSettings,
    onSaved,
    errorFallback: t("settings.site.saveError"),
  });

  const scheduleUpdate = (key: keyof SiteSettings, value: string | boolean, immediate: boolean) => {
    update((prev) => ({ ...prev, [key]: value }), { immediate });
  };

  const field = (key: keyof SiteSettings, label: string, max: number, helper?: string) => (
    <TextField
      label={label}
      value={String(form[key])}
      disabled={!canEdit}
      onChange={(e) => scheduleUpdate(key, e.target.value, false)}
      onBlur={handleBlur}
      helperText={helper}
      slotProps={{ htmlInput: { maxLength: max } }}
    />
  );

  return (
    <Stack className="bk-settings-stack">
      <AutoSaveError error={error} />
      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.site.basicInfo")} action={statusNode} />
        <div className="bk-settings-field-grid">
          <TextField
            label={t("settings.site.siteName")}
            required
            value={form.name}
            disabled={!canEdit}
            error={!form.name.trim()}
            onChange={(e) => scheduleUpdate("name", e.target.value, false)}
            onBlur={handleBlur}
            slotProps={{ htmlInput: { maxLength: 80 } }}
          />
          {field("tagline", t("settings.site.tagline"), 120)}
          <FormControl fullWidth className="bk-settings-field-full">
            <InputLabel id="site-default-language-label">{t("settings.site.defaultLanguage")}</InputLabel>
            <Select
              labelId="site-default-language-label"
              label={t("settings.site.defaultLanguage")}
              value={form.defaultLanguage}
              disabled={!canEdit}
              onChange={(e: { target: { value: string } }) =>
                scheduleUpdate("defaultLanguage", (normalizeAppLocale(e.target.value) ?? DEFAULT_LOCALE) as AppLocale, true)
              }
            >
              <MenuItem value="zh-CN">{t("common.locales.zhCN")}</MenuItem>
              <MenuItem value="en">{t("common.locales.en")}</MenuItem>
            </Select>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
              {t("settings.site.defaultLanguageHelper")}
            </Typography>
          </FormControl>
          <TextField
            className="bk-settings-field-full"
            label={t("settings.site.description")}
            multiline
            minRows={3}
            value={form.description}
            disabled={!canEdit}
            onChange={(e) => scheduleUpdate("description", e.target.value, false)}
            onBlur={handleBlur}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        </div>
      </Stack>
      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.site.optionalFeatures")} />
        <div className="bk-settings-toggle-list">
          <div className="bk-settings-toggle-row">
            <Typography sx={{ minWidth: 0 }}>{t("settings.site.virtualLibraryEnabled")}</Typography>
            <Switch
              checked={form.virtualLibraryEnabled}
              disabled={!canEdit}
              sx={{ flexShrink: 0 }}
              slotProps={{ input: { "aria-label": t("settings.site.virtualLibraryEnabled") } }}
              onChange={(_, checked) => scheduleUpdate("virtualLibraryEnabled", checked, true)}
            />
          </div>
        </div>
      </Stack>
      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.site.domainAndSearch")} />
        <div className="bk-settings-field-grid">
          {field("publicUrl", t("settings.site.publicUrl"), 255, t("settings.site.publicUrlHelper"))}
          {field("keywords", t("settings.site.keywords"), 250, t("settings.site.keywordsHelper"))}
        </div>
        <div className="bk-settings-toggle-list">
          <div className="bk-settings-toggle-row">
            <Typography sx={{ minWidth: 0 }}>{t("settings.site.allowIndexing")}</Typography>
            <Switch
              checked={form.allowIndexing}
              disabled={!canEdit}
              sx={{ flexShrink: 0 }}
              slotProps={{ input: { "aria-label": t("settings.site.allowIndexing") } }}
              onChange={(_, checked) => scheduleUpdate("allowIndexing", checked, true)}
            />
          </div>
        </div>
      </Stack>
      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.site.filingAndFooter")} />
        <div className="bk-settings-field-grid">
          {field("icpNumber", t("settings.site.icpNumber"), 80)}
          {field("policeNumber", t("settings.site.policeNumber"), 80)}
          {field("copyright", t("settings.site.copyright"), 200)}
          <TextField
            type="email"
            label={t("settings.site.contactEmail")}
            value={form.contactEmail}
            disabled={!canEdit}
            onChange={(e) => scheduleUpdate("contactEmail", e.target.value, false)}
            onBlur={handleBlur}
            slotProps={{ htmlInput: { maxLength: 254 } }}
          />
        </div>
      </Stack>
    </Stack>
  );
}