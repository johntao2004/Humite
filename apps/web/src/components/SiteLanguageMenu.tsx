import { useState } from "react";
import { Dropdown } from "@/ui/antd";
import { IconButton } from "@/ui/buttons";
import { PublicOutlined, SystemThemeOutlined } from "@/ui/icons";
import { type SxProps } from "@/ui/primitives";
import { useAuth } from "../auth/AuthContext";
import { useI18n } from "../i18n/I18nContext";
import { normalizeAppLocale } from "../i18n/locale-resolution";
import type { AppLocale } from "../i18n/types";
import { tokens } from "../theme/tokens";

const triggerSx = {
  width: 36,
  minWidth: 36,
  height: 36,
  minHeight: 36,
};

export function SiteLanguageMenu({
  sx = triggerSx,
  onError,
}: {
  sx?: SxProps;
  onError?: (message: string) => void;
}) {
  const { user } = useAuth();
  const { locale, source, setLanguage, t } = useI18n();
  const [open, setOpen] = useState(false);

  const hasExplicitPreference = user
    ? Boolean(normalizeAppLocale(user.preferredLanguage)) || source === "guest"
    : source === "guest";
  const selectedKey = hasExplicitPreference ? locale : "AUTO";
  const currentLabel = locale === "en" ? t("common.locales.en") : t("common.locales.zhCN");

  return (
    <Dropdown
      open={open}
      onOpenChange={setOpen}
      trigger={["hover", "click"]}
      placement="bottomRight"
      destroyOnHidden
      transitionName=""
      menu={{
        selectable: true,
        selectedKeys: [selectedKey],
        items: [
          { key: "AUTO", label: t("common.locales.auto"), icon: <SystemThemeOutlined /> },
          { type: "divider" },
          { key: "zh-CN", label: t("common.locales.zhCN") },
          { key: "en", label: t("common.locales.en") },
        ],
        onClick: ({ key }) => {
          setOpen(false);
          onError?.("");
          const nextLocale: AppLocale | null = key === "AUTO" ? null : (key as AppLocale);
          void Promise.resolve(setLanguage(nextLocale)).catch((reason: unknown) => {
            onError?.(reason instanceof Error && reason.message ? reason.message : t("nav.language.switchFailed"));
          });
        },
      }}
    >
      <IconButton
        type="button"
        aria-label={t("nav.language.ariaLabel")}
        aria-haspopup="menu"
        aria-expanded={open}
        title={hasExplicitPreference ? currentLabel : t("nav.language.autoTitle", { label: currentLabel })}
        sx={sx}
      >
        <PublicOutlined sx={{ fontSize: tokens.layout.iconSize }} />
      </IconButton>
    </Dropdown>
  );
}
