import { tokens } from "../theme/tokens";
import {
  AppstoreAddOutlined,
  AppstoreOutlined,
  ArrowDownOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  BgColorsOutlined,
  BlockOutlined,
  BoldOutlined,
  BookFilled,
  BookOutlined,
  BugOutlined,
  CheckCircleOutlined as AntCheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CloudUploadOutlined as AntCloudUploadOutlined,
  CopyOutlined,
  CopyrightOutlined as AntCopyrightOutlined,
  DatabaseOutlined,
  DeleteOutlined as AntDeleteOutlined,
  DesktopOutlined,
  DragOutlined,
  DownOutlined,
  EditOutlined as AntEditOutlined,
  EnterOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  FileAddOutlined,
  FileOutlined,
  FileTextOutlined,
  FilterOutlined,
  FolderOpenOutlined,
  FolderOutlined as AntFolderOutlined,
  FontSizeOutlined,
  GithubOutlined,
  GlobalOutlined,
  HomeOutlined as AntHomeOutlined,
  InfoCircleOutlined,
  LeftOutlined,
  LockOutlined as AntLockOutlined,
  LogoutOutlined as AntLogoutOutlined,
  MailOutlined as AntMailOutlined,
  MenuOutlined,
  MinusOutlined,
  MoonOutlined,
  MoreOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QuestionOutlined,
  ReadOutlined,
  ReloadOutlined,
  RightOutlined,
  RollbackOutlined,
  RotateLeftOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  SearchOutlined,
  SecurityScanOutlined,
  SettingOutlined,
  SlidersOutlined,
  StarOutlined,
  SunOutlined,
  SyncOutlined,
  TeamOutlined,
  UnderlineOutlined,
  UndoOutlined,
  UnorderedListOutlined,
  UpOutlined,
  UploadOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { createElement, forwardRef, type CSSProperties, type ForwardRefExoticComponent, type RefAttributes } from "react";

// Humite 本地图标约定保留语义名称和旧展示属性，使页面使用 Ant Design 时无需混入第二套图标系统。
/**
 * Local icon contract for Humite.
 *
 * Screens keep semantic icon names and occasionally pass legacy presentation
 * props (`sx`, `fontSize`, `color`). Keeping that semantic
 * contract here lets the application use Ant Design without leaking a
 * second icon system into every screen.
 */
export type HumiteIconProps = {
  sx?: Record<string, unknown>;
  fontSize?: "small" | "medium" | "large" | "inherit" | string;
  color?: string;
  className?: string;
  style?: CSSProperties;
  [key: string]: unknown;
};

type HumiteIcon = ForwardRefExoticComponent<HumiteIconProps & RefAttributes<HTMLSpanElement>>;

const sxAliases: Record<string, string> = {
  bgcolor: "backgroundColor",
  m: "margin",
  mt: "marginTop",
  mr: "marginRight",
  mb: "marginBottom",
  ml: "marginLeft",
  mx: "marginInline",
  my: "marginBlock",
  p: "padding",
  pt: "paddingTop",
  pr: "paddingRight",
  pb: "paddingBottom",
  pl: "paddingLeft",
  px: "paddingInline",
  py: "paddingBlock",
};

const spacingProperties = new Set([
  "margin", "marginTop", "marginRight", "marginBottom", "marginLeft", "marginInline", "marginBlock",
  "padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "paddingInline", "paddingBlock",
  "gap", "rowGap", "columnGap",
]);

const unitlessProperties = new Set([
  "animationIterationCount", "columnCount", "fillOpacity", "flex", "flexGrow", "flexShrink", "fontWeight",
  "gridArea", "gridColumn", "gridColumnEnd", "gridColumnStart", "gridRow", "gridRowEnd", "gridRowStart",
  "lineHeight", "opacity", "order", "orphans", "tabSize", "widows", "zIndex", "zoom",
]);

function sxValue(key: string, value: unknown): unknown {
  if (value === undefined || value === null || value === false || typeof value === "object") return undefined;
  if (typeof value === "string") return resolveColor(value);
  if (typeof value !== "number") return value;
  if (unitlessProperties.has(key)) return value;
  if (spacingProperties.has(key)) return `${value * 8}px`;
  if (key === "borderRadius") return value === 0 ? "0px" : value >= tokens.radius.full ? `${tokens.radius.full}px` : `${tokens.radius.md}px`;
  return `${value}px`;
}

function sxToStyle(sx: Record<string, unknown> | undefined): CSSProperties {
  if (!sx) return {};
  const style: Record<string, unknown> = {};
  Object.entries(sx).forEach(([rawKey, rawValue]) => {
    if (rawKey.startsWith("&") || rawKey.startsWith("@")) return;
    const key = sxAliases[rawKey] ?? rawKey;
    const value = sxValue(key, rawValue);
    if (value !== undefined) style[key] = value;
  });
  return style as CSSProperties;
}

function resolveColor(color: string | undefined) {
  if (!color) return undefined;
  const colors: Record<string, string> = {
    primary: "var(--color-primary)",
    "primary.main": "var(--color-primary)",
    "primary.light": "var(--color-primary-soft)",
    "primary.dark": "var(--color-primary-hover)",
    secondary: "var(--color-focus)",
    "secondary.main": "var(--color-focus)",
    "secondary.light": "color-mix(in srgb, var(--color-focus) 78%, var(--color-primitive-white))",
    "secondary.dark": "color-mix(in srgb, var(--color-focus) 78%, var(--color-primitive-black))",
    success: "var(--color-success)",
    "success.main": "var(--color-success)",
    warning: "var(--color-warning)",
    "warning.main": "var(--color-warning)",
    error: "var(--color-error)",
    "error.main": "var(--color-error)",
    "text.primary": "var(--color-text-primary)",
    "text.secondary": "var(--color-text-secondary)",
    "text.disabled": "var(--color-text-muted)",
    "background.default": "var(--color-canvas)",
    "background.paper": "var(--color-surface)",
    divider: "var(--color-border)",
    "common.white": "var(--color-primitive-white)",
    "common.black": "var(--color-primitive-black)",
    inherit: "inherit",
  };
  return colors[color] ?? color;
}

// 归一化不同 Ant Design 图标在 896×896 画框内的墨水占位，避免工具栏与全站图标显得有大有小。
// Normalizes Ant Design glyph ink-box variance inside the 896×896 viewBox so toolbar and global icons share one visual scale.
const iconOpticalScale: Partial<Record<keyof typeof ant, number>> = {
  ArrowDownOutlined: 1.08,
  ArrowLeftOutlined: 1.08,
  ArrowRightOutlined: 1.08,
  ArrowUpOutlined: 1.08,
  AppstoreOutlined: 1.08,
  BlockOutlined: 1.08,
  BookFilled: 0.89,
  BookOutlined: 0.89,
  BugOutlined: 0.89,
  CheckCircleOutlined: 0.89,
  ClockCircleOutlined: 0.89,
  CloseOutlined: 1.08,
  CloudUploadOutlined: 0.9,
  CopyOutlined: 0.89,
  CopyrightOutlined: 0.89,
  DatabaseOutlined: 0.89,
  DesktopOutlined: 0.9,
  EnterOutlined: 1.08,
  ExclamationCircleOutlined: 0.89,
  FileAddOutlined: 0.89,
  FileOutlined: 0.89,
  FileTextOutlined: 0.89,
  FolderOpenOutlined: 0.9,
  GithubOutlined: 0.89,
  GlobalOutlined: 0.89,
  HomeOutlined: 0.88,
  InfoCircleOutlined: 0.89,
  LogoutOutlined: 0.91,
  MailOutlined: 0.9,
  PictureOutlined: 0.9,
  PlayCircleOutlined: 0.89,
  PlusOutlined: 1.08,
  ReadOutlined: 0.9,
  RollbackOutlined: 1.08,
  SafetyCertificateOutlined: 0.87,
  ScheduleOutlined: 0.9,
  SecurityScanOutlined: 0.87,
  SettingOutlined: 0.89,
  SunOutlined: 0.89,
  UnorderedListOutlined: 1.04,
  UploadOutlined: 1.06,
  WarningOutlined: 0.88,
};

function createIcon(Component: unknown, opticalScale?: number): HumiteIcon {
  return forwardRef<HTMLSpanElement, HumiteIconProps>(function HumiteIcon({ sx, fontSize, color, className, style, ...rest }, ref) {
    const size = fontSize === "small" ? 16 : fontSize === "large" ? 24 : fontSize === "medium" ? 20 : typeof fontSize === "string" && fontSize !== "inherit" ? fontSize : undefined;
    const iconProps = { ref, "aria-hidden": rest["aria-label"] ? undefined : true, ...(rest as Record<string, unknown>) };
    const spanStyle: CSSProperties & { "--bk-icon-scale"?: string } = {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      fontSize: size as CSSProperties["fontSize"],
      color: resolveColor(color as string | undefined),
      ...(opticalScale !== undefined && opticalScale !== 1 ? { "--bk-icon-scale": String(opticalScale) } : {}),
      ...(style as CSSProperties),
      ...sxToStyle(sx as Record<string, unknown> | undefined),
    };
    return createElement(
      "span",
      {
        className: `bk-icon ${className ?? ""}`.trim(),
        ...(opticalScale !== undefined && opticalScale !== 1 ? { "data-optical-scale": String(opticalScale) } : {}),
        style: spanStyle,
      },
      createElement(Component as any, iconProps),
    );
  });
}

const ant = {
  AppstoreAddOutlined, AppstoreOutlined, ArrowDownOutlined, ArrowLeftOutlined, ArrowRightOutlined, ArrowUpOutlined,
  BgColorsOutlined, BlockOutlined, BoldOutlined, BookFilled, BookOutlined, BugOutlined, CheckCircleOutlined: AntCheckCircleOutlined, CheckOutlined,
  ClockCircleOutlined, CloseOutlined, CloudUploadOutlined: AntCloudUploadOutlined, CopyOutlined, CopyrightOutlined: AntCopyrightOutlined, DatabaseOutlined, DeleteOutlined: AntDeleteOutlined, DesktopOutlined,
  DragOutlined, DownOutlined, EditOutlined: AntEditOutlined, EnterOutlined, ExclamationCircleOutlined, ExportOutlined, FileAddOutlined, FileOutlined,
  FileTextOutlined, FilterOutlined, FolderOpenOutlined, FolderOutlined: AntFolderOutlined, FontSizeOutlined, GithubOutlined, GlobalOutlined,
  HomeOutlined: AntHomeOutlined, InfoCircleOutlined, LeftOutlined, LockOutlined: AntLockOutlined, LogoutOutlined: AntLogoutOutlined, MailOutlined: AntMailOutlined, MenuOutlined, MinusOutlined, MoonOutlined, MoreOutlined,
  PictureOutlined, PlayCircleOutlined, PlusOutlined, QuestionOutlined, ReadOutlined, ReloadOutlined, RightOutlined,
  RollbackOutlined, RotateLeftOutlined, SafetyCertificateOutlined, ScheduleOutlined, SearchOutlined, SecurityScanOutlined,
  SettingOutlined, SlidersOutlined, StarOutlined, SunOutlined, SyncOutlined, TeamOutlined, UnderlineOutlined,
  UndoOutlined, UnorderedListOutlined, UpOutlined, UploadOutlined, EyeInvisibleOutlined, EyeOutlined, WarningOutlined,
};
const icon = (name: keyof typeof ant) => createIcon(ant[name] ?? QuestionOutlined, iconOpticalScale[name]);

export const AccessTimeRounded = icon("ClockCircleOutlined");
export const AddRounded = icon("PlusOutlined");
export const AdminPanelSettingsOutlined = icon("SafetyCertificateOutlined");
export const ArrowBackIosNewRounded = icon("LeftOutlined");
export const ArrowBackRounded = icon("ArrowLeftOutlined");
export const ArrowDownwardRounded = icon("ArrowDownOutlined");
export const ExpandMoreRounded = icon("DownOutlined");
export const ArrowForwardIosRounded = icon("RightOutlined");
export const ArrowForwardRounded = icon("ArrowRightOutlined");
export const ArrowUpwardRounded = icon("ArrowUpOutlined");
export const AutoAwesomeOutlined = icon("StarOutlined");
export const AutoStoriesOutlined = icon("ReadOutlined");
export const AutoStoriesRounded = icon("ReadOutlined");
export const BookmarkAddOutlined = icon("FileAddOutlined");
export const BookmarkBorderRounded = icon("BookOutlined");
export const BookmarkRounded = icon("BookFilled");
export const CategoryOutlined = icon("AppstoreOutlined");
export const CheckCircleOutlineRounded = icon("CheckCircleOutlined");
export const CheckCircleOutlined = icon("CheckCircleOutlined");
export const CheckRounded = icon("CheckOutlined");
export const CloseRounded = icon("CloseOutlined");
export const CloudUploadOutlined = icon("CloudUploadOutlined");
export const CollectionsBookmarkOutlined = icon("BookOutlined");
export const ContentCopyRounded = icon("CopyOutlined");
export const DeleteForeverOutlined = icon("DeleteOutlined");
export const DeleteOutlineRounded = icon("DeleteOutlined");
export const DeleteOutlined = icon("DeleteOutlined");
export const DescriptionOutlined = icon("FileTextOutlined");
export const DragIndicatorRounded = icon("DragOutlined");
export const DriveFileMoveOutlined = icon("FolderOpenOutlined");
export const DriveFileRenameOutlineRounded = icon("EditOutlined");
export const EditNoteRounded = icon("EditOutlined");
export const EditOutlined = icon("EditOutlined");
export const ErrorOutlineRounded = icon("ExclamationCircleOutlined");
export const ErrorOutlined = icon("ExclamationCircleOutlined");
export const FilterListRounded = icon("FilterOutlined");
export const FolderOutlined = icon("FolderOutlined");
export const FontDownloadOutlined = icon("FontSizeOutlined");
export const FontDownloadRounded = icon("FontSizeOutlined");
export const FormatBoldRounded = icon("BoldOutlined");
export const FormatListBulletedRounded = icon("UnorderedListOutlined");
export const FormatQuoteRounded = icon("BlockOutlined");
export const FormatSizeRounded = icon("FontSizeOutlined");
export const FormatUnderlinedRounded = icon("UnderlineOutlined");
export const GppGoodOutlined = icon("SecurityScanOutlined");
export const GridOnRounded = icon("AppstoreOutlined");
export const HomeOutlined = icon("HomeOutlined");
export const InfoOutlined = icon("InfoCircleOutlined");
export const ImageOutlined = icon("PictureOutlined");
export const InsertDriveFileOutlined = icon("FileOutlined");
export const KeyboardArrowUpRounded = icon("UpOutlined");
export const KeyboardReturnRounded = icon("EnterOutlined");
export const LibraryAddOutlined = icon("AppstoreAddOutlined");
export const LibraryBooksOutlined = icon("BookOutlined");
export const LockOutlined = icon("LockOutlined");
export const LockResetRounded = icon("SafetyCertificateOutlined");
export const LockRounded = icon("LockOutlined");
export const LogoutOutlined = icon("LogoutOutlined");
export const LogoutRounded = icon("LogoutOutlined");
export const MeetingRoomRounded = icon("EnterOutlined");
export const MenuBookOutlined = icon("BookOutlined");
export const MenuBookRounded = icon("BookOutlined");
export const MenuRounded = icon("MenuOutlined");
export const MoreVert = icon("MoreOutlined");
export const NavigateBeforeRounded = icon("LeftOutlined");
export const NavigateNextRounded = icon("RightOutlined");
export const NoteAddOutlined = icon("FileAddOutlined");
export const NotesOutlined = icon("FileTextOutlined");
export const PaletteOutlined = icon("BgColorsOutlined");
export const PeopleAltOutlined = icon("TeamOutlined");
export const PlayArrowRounded = icon("PlayCircleOutlined");
export const PublicOutlined = icon("GlobalOutlined");
export const RefreshRounded = icon("ReloadOutlined");
export const RemoveRounded = icon("MinusOutlined");
export const RestartAltOutlined = icon("UndoOutlined");
export const RestoreFromTrashOutlined = icon("RollbackOutlined");
export const ScheduleRounded = icon("ScheduleOutlined");
export const SearchRounded = icon("SearchOutlined");
export const SettingsBrightnessOutlined = icon("SunOutlined");
export const DarkModeOutlined = icon("MoonOutlined");
export const SystemThemeOutlined = icon("DesktopOutlined");
export const SettingsOutlined = icon("SettingOutlined");
export const StorageRounded = icon("DatabaseOutlined");
export const SyncRounded = icon("SyncOutlined");
export const ThreeDRotationOutlined = icon("RotateLeftOutlined");
export const TuneRounded = icon("SlidersOutlined");
export const UploadFileOutlined = icon("UploadOutlined");
export const VisibilityOffOutlined = icon("EyeInvisibleOutlined");
export const VisibilityOutlined = icon("EyeOutlined");
export const WarningAmberRounded = icon("WarningOutlined");
export const GitHubOutlined = icon("GithubOutlined");
export const OpenInNewOutlined = icon("ExportOutlined");
export const BugReportOutlined = icon("BugOutlined");
export const CopyrightOutlined = icon("CopyrightOutlined");
export const MailOutlined = icon("MailOutlined");
