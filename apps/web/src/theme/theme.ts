// 从设计 token 构建各主题语义颜色及 Ant Design 配置，页面不另定义品牌基础色。
// Builds semantic theme colors and Ant Design configuration from design tokens rather than page-local brand palettes.
import antdTheme from "antd/es/theme";
import type { ReaderTheme } from "../components/readers/reader-fonts";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import type { UiTheme } from "../ui/primitives";
import { tokens } from "./tokens";

type HumiteThemeColors = { [Key in keyof typeof tokens.color.semantic]: string };

export interface HumiteThemeOption {
  label: string;
  reader: { background: string; foreground: string; muted: string };
  colors: HumiteThemeColors;
}

const semantic = tokens.color.semantic;
const breakpointValues: Record<string, number> = {
  xs: 0,
  sm: tokens.layout.breakpointMobile,
  md: tokens.layout.breakpointTablet,
  lg: tokens.layout.breakpointDesktop,
  xl: tokens.layout.breakpointWide,
};

export const humiteThemeOptions: Record<ReaderTheme, HumiteThemeOption> = {
  PAPER: {
    label: "纸张",
    reader: { background: semantic.canvas, foreground: semantic.textPrimary, muted: semantic.textMuted },
    colors: { ...semantic, surfaceInput: tokens.color.primitive.white },
  },
  WHITE: {
    label: "明亮",
    reader: { background: tokens.color.primitive.white, foreground: semantic.textPrimary, muted: semantic.textMuted },
    colors: {
      ...semantic,
      canvas: tokens.color.primitive.white,
      surface: tokens.color.primitive.white,
      surfaceCard: tokens.color.primitive.white,
      surfaceInput: tokens.color.primitive.white,
      surfaceSoft: semantic.canvas,
      surfaceStrong: semantic.surfaceSoft,
      surfaceCreamStrong: semantic.surfaceSoft,
    },
  },
  NIGHT: {
    label: "夜间",
    reader: { background: semantic.surfaceDark, foreground: semantic.textOnDark, muted: tokens.color.primitive.ink300 },
    colors: {
      ...semantic,
      canvas: semantic.surfaceDark,
      surface: semantic.surfaceDarkRaised,
      surfaceCard: semantic.surfaceDarkRaised,
      surfaceInput: semantic.surfaceDarkSoft,
      surfaceSoft: semantic.surfaceDarkSoft,
      surfaceStrong: tokens.color.primitive.ink700,
      surfaceCreamStrong: semantic.surfaceDarkRaised,
      textPrimary: semantic.textOnDark,
      bodyStrong: semantic.textOnDark,
      textSecondary: tokens.color.primitive.cream300,
      textMuted: tokens.color.primitive.ink300,
      textMutedSoft: tokens.color.primitive.ink300,
      textOnDarkSoft: tokens.color.primitive.ink400,
      border: tokens.color.primitive.ink700,
      borderSoft: tokens.color.primitive.ink700,
      borderStrong: tokens.color.primitive.ink500,
      primarySoft: tokens.color.primitive.coral700,
      focus: semantic.primary,
    },
  },
};

export function getThemeLabel(mode: ReaderTheme, locale: AppLocale = getActiveLocale()): string {
  return translate(locale, `nav.theme.options.${mode}`);
}

export function getHumiteThemeOptions(
  locale: AppLocale = getActiveLocale(),
): Record<ReaderTheme, HumiteThemeOption> {
  return {
    PAPER: { ...humiteThemeOptions.PAPER, label: getThemeLabel("PAPER", locale) },
    WHITE: { ...humiteThemeOptions.WHITE, label: getThemeLabel("WHITE", locale) },
    NIGHT: { ...humiteThemeOptions.NIGHT, label: getThemeLabel("NIGHT", locale) },
  };
}

export function createHumiteTheme(mode: ReaderTheme): UiTheme {
  const colors = humiteThemeOptions[mode].colors;
  return {
    palette: {
      mode: mode === "NIGHT" ? "dark" : "light",
      primary: { main: colors.primary, light: colors.primarySoft, dark: colors.primaryHover },
      secondary: { main: colors.accentTeal },
      success: { main: colors.success },
      warning: { main: colors.warning },
      error: { main: colors.error },
      background: { default: colors.canvas, paper: colors.surface },
      text: { primary: colors.textPrimary, secondary: colors.textSecondary, disabled: colors.textMuted, onDark: colors.textOnDark },
      divider: colors.border,
      action: { hover: colors.surfaceSoft },
    },
    spacing: (value) => `${value * 8}px`,
    shape: { borderRadius: tokens.radius.md },
    transitions: {
      create: (properties, options = {}) => `${Array.isArray(properties) ? properties.join(", ") : properties} ${options.duration ?? 180}ms ${options.easing ?? "cubic-bezier(0.4, 0, 0.2, 1)"}`,
      duration: { standard: 180, shorter: 120 },
      easing: { easeInOut: "cubic-bezier(0.4, 0, 0.2, 1)" },
    },
    breakpoints: { down: (key) => `@media (max-width: ${(breakpointValues[key] ?? tokens.layout.breakpointMobile) - 0.05}px)`, up: (key) => `@media (min-width: ${breakpointValues[key] ?? 0}px)` },
    zIndex: { fab: 1100 },
  };
}

export function createAntdTheme(mode: ReaderTheme) {
  const colors = humiteThemeOptions[mode].colors;
  return {
    algorithm: mode === "NIGHT" ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    components: {
      Skeleton: {
        gradientFromColor: colors.surfaceSoft,
        gradientToColor: colors.surfaceStrong,
        blockRadius: tokens.radius.sm,
        titleHeight: tokens.typography.fontSize.titleSm,
        paragraphLiHeight: tokens.typography.fontSize.bodySm,
        paragraphMarginTop: tokens.spacing[3],
      },
      Notification: {
        fontSize: tokens.typography.fontSize.bodySm,
        fontSizeLG: tokens.typography.fontSize.bodySm,
        lineHeightLG: tokens.typography.lineHeight.body,
      },
      Button: {
        contentFontSize: tokens.typography.fontSize.button,
        contentFontSizeSM: tokens.typography.fontSize.button,
        contentFontSizeLG: tokens.typography.fontSize.button,
        onlyIconSize: tokens.layout.iconSize,
        onlyIconSizeSM: tokens.layout.iconSize,
        onlyIconSizeLG: tokens.layout.iconSize,
        controlHeight: tokens.layout.controlHeight,
        controlHeightSM: 32,
        controlHeightLG: 48,
        paddingInline: tokens.spacing[5],
        paddingInlineSM: tokens.spacing[3],
        paddingInlineLG: tokens.spacing[6],
        borderRadius: tokens.radius.md,
        primaryShadow: "none",
        defaultShadow: "none",
        defaultBg: colors.surfaceCard,
        defaultColor: colors.textPrimary,
        defaultBorderColor: colors.border,
        defaultHoverBg: colors.surfaceSoft,
        defaultHoverColor: colors.textPrimary,
        defaultHoverBorderColor: colors.borderStrong,
        defaultActiveBg: colors.surfaceStrong,
        defaultActiveColor: colors.textPrimary,
        defaultActiveBorderColor: colors.borderStrong,
        textHoverBg: colors.surfaceSoft,
        textTextColor: colors.textPrimary,
        textTextHoverColor: colors.textPrimary,
        textTextActiveColor: colors.textPrimary,
        dangerShadow: "none",
        fontWeight: tokens.typography.fontWeight.medium,
      },
      Card: {
        borderRadiusLG: tokens.radius.lg,
        colorBorderSecondary: colors.borderSoft,
        colorBgContainer: colors.surfaceCard,
        boxShadow: "none",
        boxShadowTertiary: "none",
        bodyPadding: tokens.spacing.xl,
      },
      Dropdown: {
        fontSize: tokens.typography.fontSize.bodySm,
        controlHeight: tokens.layout.menuItemHeight,
        borderRadiusLG: tokens.radius.lg,
        controlItemBgHover: colors.surfaceSoft,
        controlItemBgActive: colors.surfaceStrong,
        controlItemBgActiveHover: colors.surfaceStrong,
      },
      Input: {
        activeBorderColor: colors.primary,
        hoverBorderColor: colors.primary,
        activeShadow: tokens.shadow.focus,
        colorBgContainer: colors.surfaceInput,
        colorBorder: colors.borderStrong,
        controlHeight: tokens.layout.controlHeight,
        controlHeightSM: tokens.layout.controlHeight,
        controlHeightLG: tokens.layout.controlHeight,
        inputFontSize: tokens.typography.fontSize.body,
        inputFontSizeSM: tokens.typography.fontSize.body,
        inputFontSizeLG: tokens.typography.fontSize.body,
        borderRadius: tokens.radius.md,
        paddingInline: tokens.layout.inputPaddingInline,
        paddingInlineSM: tokens.layout.inputPaddingInline,
        paddingInlineLG: tokens.layout.inputPaddingInline,
        paddingBlock: 0,
        paddingBlockSM: 0,
        paddingBlockLG: 0,
      },
      DatePicker: {
        activeBorderColor: colors.primary,
        hoverBorderColor: colors.primary,
        activeShadow: tokens.shadow.focus,
        colorBgContainer: colors.surfaceInput,
        colorBorder: colors.borderStrong,
        controlHeight: tokens.layout.controlHeight,
        borderRadius: tokens.radius.md,
        inputFontSize: tokens.typography.fontSize.body,
        paddingInline: tokens.layout.inputPaddingInline,
      },
      Modal: {
        fontSize: tokens.typography.fontSize.bodySm,
        fontSizeLG: tokens.typography.fontSize.titleSm,
        titleFontSize: tokens.typography.fontSize.titleSm,
        borderRadiusLG: tokens.radius.lg,
        contentBg: colors.surfaceCard,
        headerBg: colors.surfaceCard,
        boxShadow: "none",
      },
      Drawer: {
        fontSize: tokens.typography.fontSize.bodySm,
        colorBgElevated: colors.surfaceCard,
        paddingLG: tokens.spacing.lg,
      },
      Menu: {
        fontSize: tokens.typography.fontSize.bodySm,
        itemHeight: tokens.layout.menuItemHeight,
        itemBorderRadius: tokens.radius.md,
        itemSelectedBg: colors.surfaceStrong,
        itemHoverBg: colors.surfaceSoft,
        itemSelectedColor: colors.textPrimary,
      },
      Select: {
        colorBgContainer: colors.surfaceInput,
        colorBorder: colors.borderStrong,
        optionSelectedBg: colors.surfaceStrong,
        optionSelectedColor: colors.textPrimary,
        optionActiveBg: colors.surfaceSoft,
        activeBorderColor: colors.primary,
        hoverBorderColor: colors.primary,
        activeOutlineColor: colors.primarySoft,
        controlHeight: tokens.layout.controlHeight,
        controlHeightSM: tokens.layout.controlHeight,
        controlHeightLG: tokens.layout.controlHeight,
        singleItemHeightLG: tokens.layout.controlHeight,
        fontSize: tokens.typography.fontSize.body,
        fontSizeSM: tokens.typography.fontSize.body,
        fontSizeLG: tokens.typography.fontSize.body,
        borderRadius: tokens.radius.md,
      },
      Table: {
        headerBg: colors.surfaceSoft,
        headerColor: colors.textSecondary,
        rowHoverBg: colors.surfaceSoft,
        borderColor: colors.border,
      },
      Tabs: {
        inkBarColor: colors.primary,
        itemColor: colors.textMuted,
        itemHoverColor: colors.textPrimary,
        itemSelectedColor: colors.textPrimary,
        itemActiveColor: colors.textPrimary,
        horizontalItemGutter: tokens.spacing[6],
        horizontalItemPadding: `${tokens.spacing[2]}px 0`,
        horizontalMargin: `0 0 ${tokens.spacing[6]}px 0`,
        titleFontSize: tokens.typography.fontSize.bodySm,
      },
      Tag: {
        defaultBg: colors.surfaceCard,
        defaultColor: colors.textPrimary,
      },
    },
    token: {
      colorPrimary: colors.primary,
      colorPrimaryHover: colors.primaryHover,
      colorPrimaryActive: colors.primaryHover,
      colorTextLightSolid: colors.textOnPrimary,
      colorSuccess: colors.success,
      colorWarning: colors.warning,
      colorError: colors.error,
      colorInfo: colors.focus,
      colorText: colors.textPrimary,
      colorTextSecondary: colors.textSecondary,
      colorTextTertiary: colors.textMuted,
      colorTextQuaternary: colors.textMutedSoft,
      colorTextPlaceholder: colors.textMuted,
      colorTextDisabled: colors.textMutedSoft,
      colorIcon: colors.textSecondary,
      colorIconHover: colors.textPrimary,
      colorBgBase: colors.canvas,
      colorBgLayout: colors.canvas,
      colorBgContainer: colors.surfaceCard,
      colorBgElevated: colors.surfaceCard,
      colorBorder: colors.border,
      colorBorderSecondary: colors.borderSoft,
      colorFillAlter: colors.surfaceSoft,
      colorFillSecondary: colors.surfaceSoft,
      colorFillTertiary: colors.surfaceSoft,
      colorFillQuaternary: colors.surfaceStrong,
      colorLink: colors.primary,
      colorLinkHover: colors.primary,
      colorLinkActive: colors.primaryHover,
      colorTextDescription: colors.textMuted,
      colorInfoBg: colors.surfaceSoft,
      colorInfoBorder: colors.border,
      colorWarningBg: colors.surfaceSoft,
      colorWarningBorder: colors.border,
      colorErrorBg: colors.surfaceSoft,
      colorErrorBorder: colors.border,
      colorSuccessBg: colors.surfaceSoft,
      colorSuccessBorder: colors.border,
      borderRadius: tokens.radius.md,
      borderRadiusSM: tokens.radius.sm,
      borderRadiusLG: tokens.radius.lg,
      borderRadiusXS: tokens.radius.xs,
      controlHeight: tokens.layout.controlHeight,
      controlHeightSM: 32,
      controlHeightLG: 48,
      paddingXS: tokens.spacing.xs,
      paddingSM: tokens.spacing.sm,
      padding: tokens.spacing.md,
      paddingLG: tokens.spacing.lg,
      marginXS: tokens.spacing.xs,
      marginSM: tokens.spacing.sm,
      margin: tokens.spacing.md,
      marginLG: tokens.spacing.lg,
      boxShadow: "none",
      boxShadowSecondary: tokens.shadow.popover,
      fontFamily: tokens.typography.fontFamily.body,
      fontSize: tokens.typography.fontSize.body,
      lineHeight: tokens.typography.lineHeight.body,
      fontSizeSM: tokens.typography.fontSize.bodySm,
      fontSizeLG: tokens.typography.fontSize.titleSm,
      fontSizeHeading1: tokens.typography.fontSize.heading,
      fontSizeHeading2: tokens.typography.fontSize.headingSm,
      fontSizeHeading3: tokens.typography.fontSize.title,
      fontSizeHeading4: tokens.typography.fontSize.titleSm,
      fontSizeHeading5: tokens.typography.fontSize.body,
      fontWeightStrong: tokens.typography.fontWeight.semibold,
    },
  };
}

export const theme = createHumiteTheme("PAPER");
