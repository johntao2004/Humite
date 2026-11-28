// 认证页面共享视觉框架，不在此组件中执行登录或账户创建。
// Shared authentication-page presentation; login and account creation happen outside this frame.
import { useSiteSettings, SiteMetadata, SiteFooter } from "../site/site-settings";
import { Button } from "@/ui/buttons";
import { Alert } from "@/ui/feedback";
import { ArrowBackRounded } from "@/ui/icons";
import { Link } from "react-router-dom";
import { Box, Stack, Typography } from "@/ui/primitives";
import { useState, type ReactNode } from "react";
import { tokens } from "../theme/tokens";
import { pageWidthSx, PageTitle } from "./PageHeader";
import { SiteLanguageMenu } from "./SiteLanguageMenu";
import { SiteThemeMenu } from "./SiteThemeMenu";
import { useIsMobileViewport } from "../hooks/useIsMobileViewport";
import { useI18n } from "../i18n/I18nContext";

export function AuthFrame({ children, title, setupLocked = false }: { children: ReactNode; title: string; setupLocked?: boolean }) {
  const site = useSiteSettings();
  const isMobile = useIsMobileViewport();
  const { t } = useI18n();
  const [languageError, setLanguageError] = useState("");
  const brandSx = {
    color: "inherit",
    textDecoration: "none",
    whiteSpace: "nowrap",
    display: "inline-flex",
    alignItems: "center",
    height: "36px",
    fontFamily: tokens.typography.fontFamily.display,
    fontWeight: tokens.typography.fontWeight.regular,
    fontSize: { xs: "20px", sm: "21px" },
    lineHeight: 1,
  };
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", gridTemplateColumns: {
      xs: "minmax(0, 1fr)",
      md: `minmax(0, 1fr) min(50%, ${tokens.layout.authPanelMax}px)`,
    } }}>
      <SiteMetadata />
      <Box sx={{ display: { xs: "none", md: "block" }, position: "relative", overflow: "hidden", bgcolor: "secondary.dark", minHeight: "100dvh" }}>
        <Box component="img" src="/covers/mountains-autumn.jpg" alt={t("common.authCoverAlt")} sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "center" }} />
        <Box sx={{ ...pageWidthSx, position: "absolute", top: 0, height: tokens.layout.navHeight, display: "flex", alignItems: "center", color: "common.white" }}>
          {setupLocked ? <Typography variant="h5" sx={brandSx}>{site.name}</Typography> : <Typography component={Link} to="/library" variant="h5" sx={brandSx}>{site.name}</Typography>}
        </Box>
      </Box>
      <Box sx={{ ...pageWidthSx, display: "flex", flexDirection: "column", minHeight: "100dvh", minWidth: 0, bgcolor: "background.default" }}>
        <Stack component="header" className="bk-auth-header" direction="row" sx={{ minHeight: tokens.layout.navHeight, alignItems: "center", justifyContent: "space-between", gap: `${tokens.spacing[3]}px` }}>
          {setupLocked ? <Typography variant="h5" sx={{ ...brandSx, display: { xs: "inline-flex", md: "none" } }}>{site.name}</Typography> : <Typography component={Link} to="/library" variant="h5" sx={{ ...brandSx, display: { xs: "inline-flex", md: "none" } }}>{site.name}</Typography>}
          {!setupLocked && !isMobile && <Button variant="text" component={Link} to="/library" startIcon={<ArrowBackRounded />} sx={{ px: 0 }}>{t("common.backHome")}</Button>}
          <Stack direction="row" spacing={1} sx={{ ml: "auto", alignItems: "center", flexShrink: 0 }}>
            <SiteLanguageMenu onError={setLanguageError} />
            <SiteThemeMenu />
          </Stack>
        </Stack>
        <Box component="main" sx={{ flex: 1, display: "flex", alignItems: "center", minWidth: 0, py: `${tokens.spacing[8]}px` }}>
          <Box sx={{ width: "100%", minWidth: 0 }}>
            <Box sx={{ mb: `${tokens.spacing[8]}px` }}>
              <PageTitle>{title}</PageTitle>
            </Box>
            {languageError && <Alert severity="error" onClose={() => setLanguageError("")} sx={{ mb: 2 }}>{languageError}</Alert>}
            {children}
          </Box>
        </Box>
        <SiteFooter />
      </Box>
    </Box>
  );
}
