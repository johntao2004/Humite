import { useState } from "react";
import { Dropdown } from "@/ui/antd";
import { IconButton } from "@/ui/buttons";
import { DarkModeOutlined, SettingsBrightnessOutlined, SystemThemeOutlined } from "@/ui/icons";
import { Box, type SxProps } from "@/ui/primitives";
import { useI18n } from "../i18n/I18nContext";
import { useHumiteTheme } from "../theme/HumiteThemeProvider";
import { getHumiteThemeOptions, getThemeLabel } from "../theme/theme";
import { tokens } from "../theme/tokens";
import type { ReaderTheme } from "./readers/reader-fonts";

const swatchSx = {
  width: tokens.spacing[5],
  height: tokens.spacing[5],
  borderRadius: `${tokens.radius.pill}px`,
  border: 1,
  borderColor: "divider",
};

const triggerSx = {
  width: 36,
  minWidth: 36,
  height: 36,
  minHeight: 36,
};

export function SiteThemeMenu({ sx = triggerSx }: { sx?: SxProps }) {
  const { mode, isAuto, setMode, followSystem } = useHumiteTheme();
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const CurrentIcon = mode === "NIGHT" ? DarkModeOutlined : SettingsBrightnessOutlined;
  const themeOptions = getHumiteThemeOptions(locale);
  const currentLabel = getThemeLabel(mode, locale);

  return <Dropdown open={open} onOpenChange={setOpen} trigger={["hover", "click"]} placement="bottomRight" menu={{
    selectable: true,
    selectedKeys: [isAuto ? "AUTO" : mode],
    items: [
      { key: "AUTO", label: t("nav.theme.followSystem"), icon: <SystemThemeOutlined /> },
      { type: "divider" },
      ...(Object.keys(themeOptions) as ReaderTheme[]).map(theme => ({
        key: theme,
        label: themeOptions[theme].label,
        icon: <Box sx={{ ...swatchSx, bgcolor: themeOptions[theme].reader.background }} />,
      })),
    ],
    onClick: ({ key }) => {
      if (key === "AUTO") followSystem();
      else setMode(key as ReaderTheme);
      setOpen(false);
    },
  }}>
    <IconButton type="button" aria-label={t("nav.theme.ariaLabel")} aria-haspopup="menu" aria-expanded={open}
      title={isAuto ? t("nav.theme.followSystemTitle", { label: currentLabel }) : currentLabel} sx={sx}>
      <CurrentIcon sx={{ fontSize: tokens.layout.iconSize }} />
    </IconButton>
  </Dropdown>;
}
