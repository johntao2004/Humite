// 个人账户资料与凭据操作集中入口，修改使用当前用户身份。
// Central entry for personal profile/credential operations under the current user identity.
import { useEffect, useState } from "react";
import { Form, Input, Select } from "../ui/antd";
import { Alert } from "../ui/feedback";
import { ChangePasswordPage } from "./ChangePasswordPage";
import { useAuth } from "../auth/AuthContext";
import { FormActions, PageContainer, PageHeader } from "../components/PageHeader";
import { Stack, Typography } from "../ui/primitives";
import { Button } from "../ui/buttons";
import { RecoveryEmailPage } from "./RecoveryEmailPage";
import { AccountTwoFactorSection } from "./AccountTwoFactorSection";
import { tokens } from "../theme/tokens";
import { useI18n } from "../i18n/I18nContext";
import { normalizeAppLocale } from "../i18n/locale-resolution";
import type { AppLocale } from "../domain/types";

const AUTO_LANGUAGE_SENTINEL = "AUTO";

interface AccountFormValues {
  username: string;
  displayName: string;
  password: string;
}

export function ProfilePage() {
  const { user, updateProfile, updateLanguagePreference } = useAuth();
  const { t } = useI18n();
  const [accountForm] = Form.useForm<AccountFormValues>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const [langBusy, setLangBusy] = useState(false);
  const [langError, setLangError] = useState("");
  const [langSaved, setLangSaved] = useState(false);

  useEffect(() => {
    if (!user) return;
    accountForm.setFieldsValue({
      username: user.username,
      displayName: user.displayName,
      password: "",
    });
  }, [accountForm, user]);

  async function save(values: AccountFormValues) {
    setBusy(true); setError(""); setSaved(false);
    try {
      await updateProfile({ username: values.username, displayName: values.displayName, currentPassword: values.password });
      accountForm.setFieldsValue({
        username: values.username.toLowerCase(),
        displayName: values.displayName.trim(),
        password: "",
      });
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("profile.saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleLanguageChange(nextValue: string) {
    setLangBusy(true);
    setLangError("");
    setLangSaved(false);
    const nextLocale: AppLocale | null = nextValue === AUTO_LANGUAGE_SENTINEL ? null : normalizeAppLocale(nextValue);
    try {
      await updateLanguagePreference(nextLocale);
      setLangSaved(true);
    } catch (reason) {
      setLangError(reason instanceof Error ? reason.message : t("profile.language.saveError"));
    } finally {
      setLangBusy(false);
    }
  }

  if (!user) return null;
  const role = {
    OWNER: t("profile.roles.OWNER"),
    ADMIN: t("profile.roles.ADMIN"),
    MEMBER: t("profile.roles.MEMBER"),
    GUEST: t("profile.roles.GUEST"),
  }[user.role];
  const currentPreference = normalizeAppLocale(user.preferredLanguage) ?? AUTO_LANGUAGE_SENTINEL;

  return <PageContainer>
    <PageHeader title={t("profile.title")} />
    <Stack spacing={3} sx={{ maxWidth: tokens.layout.readingMax, minWidth: 0 }}>
      <Stack component="section" className="bk-form-section" spacing={2} aria-label={t("profile.language.sectionTitle")}>
        <Typography component="h2" variant="h4">{t("profile.language.sectionTitle")}</Typography>
        <Form layout="vertical">
          <Form.Item label={t("profile.language.label")} extra={t("profile.language.helper")} style={{ marginBottom: 0 }}>
            <Select
              aria-label={t("profile.language.label")}
              value={currentPreference}
              disabled={langBusy}
              onChange={(value) => void handleLanguageChange(value)}
              options={[
                { value: AUTO_LANGUAGE_SENTINEL, label: t("common.locales.auto") },
                { value: "zh-CN", label: t("common.locales.zhCN") },
                { value: "en", label: t("common.locales.en") },
              ]}
            />
          </Form.Item>
        </Form>
        {langError && <Alert severity="error">{langError}</Alert>}
        {langSaved && <Alert severity="success">{t("profile.language.saved")}</Alert>}
      </Stack>
      <Stack component="section" className="bk-form-section" spacing={2} aria-label={t("profile.accountSection")}>
        <Typography component="h2" variant="h4">{t("profile.accountSection")}</Typography>
        <Typography>{t("profile.roleLabel", { role })}</Typography>
        <Form
          form={accountForm}
          layout="vertical"
          initialValues={{ username: user.username, displayName: user.displayName, password: "" }}
          onFinish={(values) => void save(values)}
        >
          <Form.Item name="username" label={t("profile.username")} extra={t("profile.usernameHelper")} required>
            <Input disabled={busy} pattern="[a-zA-Z0-9._-]{3,80}" maxLength={80} />
          </Form.Item>
          <Form.Item name="displayName" label={t("profile.displayName")} required>
            <Input disabled={busy} maxLength={120} />
          </Form.Item>
          <Form.Item name="password" label={t("profile.currentPassword")} required>
            <Input.Password autoComplete="current-password" disabled={busy} />
          </Form.Item>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          {saved && <Alert severity="success" sx={{ mb: 2 }}>{t("profile.saved")}</Alert>}
          <FormActions><Button type="submit" variant="contained" disabled={busy} sx={{ width: { xs: "100%", sm: "auto" } }}>{busy ? t("common.saving") : t("common.save")}</Button></FormActions>
        </Form>
      </Stack>
      <RecoveryEmailPage />
      <AccountTwoFactorSection />
      <Stack component="section" className="bk-form-section" spacing={2} aria-label={t("profile.passwordSection")}>
        <Typography component="h2" variant="h4">{t("profile.passwordSection")}</Typography>
        <Typography color="text.secondary">{t("profile.passwordDescription")}</Typography>
        <ChangePasswordPage embedded />
      </Stack>
    </Stack>
  </PageContainer>;
}
