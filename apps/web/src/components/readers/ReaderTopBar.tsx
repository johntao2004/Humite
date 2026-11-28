// 阅读器共用导航与工具入口，动作由父级传入以保持 EPUB/PDF 行为一致。
// Shared reader navigation/tools delegate actions to parents for consistent EPUB/PDF behavior.
import { ArrowBackRounded } from "@/ui/icons";
import { BookmarkBorderRounded } from "@/ui/icons";
import { BookmarkRounded } from "@/ui/icons";
import { FormatListBulletedRounded } from "@/ui/icons";
import { MoreVert } from "@/ui/icons";
import { NotesOutlined } from "@/ui/icons";
import { SettingsBrightnessOutlined } from "@/ui/icons";
import { AppBar } from "@/ui/primitives";
import { Box } from "@/ui/primitives";
import { IconButton } from "@/ui/buttons";
import { Menu } from "@/ui/primitives";
import { MenuItem } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { Toolbar } from "@/ui/primitives";
import { Tooltip } from "@/ui/feedback";
import { Typography } from "@/ui/primitives";
import { useState, type MouseEvent, type MouseEventHandler, type ReactNode } from "react";
import type { BookFormat } from "../../domain/types";
import { useDesktopViewport } from "../../hooks/useIsMobileViewport";
import { useI18n } from "../../i18n/I18nContext";
import { tokens } from "../../theme/tokens";
import { readerWidthSx, topNavigationSurfaceSx } from "../PageHeader";
import { READER_PROGRESS_HEIGHT } from "./reader-layout";

interface ReaderTopBarProps {
  title: string;
  subtitle: string;
  format: BookFormat | "ARTICLE";
  notesLabel?: string;
  progressPercent: number;
  tableOfContentsAvailable: boolean;
  tableOfContentsLabel?: string;
  bookmarked: boolean;
  bookmarkBusy: boolean;
  onBack: () => void;
  backLabel?: string;
  onOpenTableOfContents: () => void;
  onToggleBookmark: () => void;
  onOpenSettings: MouseEventHandler<HTMLButtonElement>;
  onOpenNotes: () => void;
  privateActions?: boolean;
  notesAvailable?: boolean;
  assistant?: ReactNode;
  collapsed?: boolean;
}

export function ReaderTopBar({
  title,
  subtitle,
  format,
  progressPercent,
  tableOfContentsAvailable,
  tableOfContentsLabel,
  bookmarked,
  bookmarkBusy,
  onBack,
  backLabel,
  onOpenTableOfContents,
  onToggleBookmark,
  onOpenSettings,
  onOpenNotes,
  privateActions = true,
  notesLabel,
  notesAvailable = privateActions,
  assistant,
  collapsed = false,
}: ReaderTopBarProps) {
  const { t } = useI18n();
  const resolvedTocLabel = tableOfContentsLabel ?? t("reader.toc.title");
  const resolvedBackLabel = backLabel ?? t("reader.back.library");
  const resolvedNotesLabel = notesLabel ?? t("reader.notes.bookTitle");
  const safeProgress = Math.max(0, Math.min(100, progressPercent));
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const compactChrome = !useDesktopViewport();
  const hasSecondaryActions = tableOfContentsAvailable || privateActions || notesAvailable;
  const closeMore = () => setMoreAnchor(null);
  const touchIconSx = {
    minWidth: tokens.layout.touchTarget,
    width: tokens.layout.touchTarget,
    minHeight: tokens.layout.touchTarget,
    height: tokens.layout.touchTarget,
  };

  return (
    <AppBar
      component="section"
      className="bk-top-nav bk-reader-control-bar"
      position="sticky"
      elevation={0}
      data-reader-format={format}
      data-reader-layout="shared"
      sx={collapsed ? { ...topNavigationSurfaceSx, minHeight: 0 } : topNavigationSurfaceSx}
    >
      {collapsed ? (
        <Box
          data-reader-chrome-collapsed="true"
          sx={{ height: 0, overflow: "hidden", opacity: 0, pointerEvents: "none" }}
        />
      ) : (
        <Toolbar
          component="nav"
          aria-label={t("reader.topBar.navAriaLabel")}
          sx={{
            ...readerWidthSx,
            minHeight: `${tokens.layout.navHeight}px !important`,
          }}
        >
          <Tooltip title={resolvedBackLabel}>
            <IconButton onClick={onBack} color="inherit" aria-label={resolvedBackLabel} sx={touchIconSx}><ArrowBackRounded /></IconButton>
          </Tooltip>
          <Box sx={{ minWidth: 0, ml: 1, flex: 1 }}>
            <Typography variant="body2" noWrap sx={{ fontWeight: tokens.typography.fontWeight.semibold }}>{title}</Typography>
            {!compactChrome && <Typography variant="caption" noWrap color="text.secondary" sx={{ display: "block" }}>{subtitle}</Typography>}
          </Box>
          {assistant}
          {compactChrome ? <Stack direction="row" sx={{ alignItems: "center", flexShrink: 0 }}>
            <Tooltip title={t("reader.topBar.settings")}>
              <IconButton onClick={onOpenSettings} color="inherit" aria-label={t("reader.topBar.settings")} sx={touchIconSx}><SettingsBrightnessOutlined /></IconButton>
            </Tooltip>
            {hasSecondaryActions && (
              <Tooltip title={t("reader.topBar.moreActions")}>
                <IconButton
                  onClick={(event: MouseEvent<HTMLButtonElement>) => setMoreAnchor(event.currentTarget)}
                  color="inherit"
                  aria-label={t("reader.topBar.moreActions")}
                  aria-haspopup="menu"
                  aria-expanded={Boolean(moreAnchor)}
                  sx={touchIconSx}
                >
                  <MoreVert />
                </IconButton>
              </Tooltip>
            )}
          </Stack> : <Stack direction="row" sx={{ alignItems: "center", flexShrink: 0 }}>
            {tableOfContentsAvailable && (
              <Tooltip title={resolvedTocLabel}>
                <IconButton onClick={onOpenTableOfContents} color="inherit" aria-label={t("reader.topBar.openToc", { label: resolvedTocLabel })} sx={touchIconSx}><FormatListBulletedRounded /></IconButton>
              </Tooltip>
            )}
            {privateActions && <Tooltip title={bookmarked ? t("reader.bookmarks.remove") : t("reader.bookmarks.add")}>
              <span>
                <IconButton disabled={bookmarkBusy} onClick={onToggleBookmark} color="inherit" aria-label={t("reader.topBar.toggleBookmark")} aria-pressed={bookmarked} sx={touchIconSx}>
                  {bookmarked ? <BookmarkRounded color="primary" /> : <BookmarkBorderRounded />}
                </IconButton>
              </span>
            </Tooltip>}
            <Tooltip title={t("reader.topBar.settings")}>
              <IconButton onClick={onOpenSettings} color="inherit" aria-label={t("reader.topBar.settings")} sx={touchIconSx}><SettingsBrightnessOutlined /></IconButton>
            </Tooltip>
            {notesAvailable && <Tooltip title={resolvedNotesLabel}>
              <IconButton onClick={onOpenNotes} color="inherit" aria-label={t("reader.topBar.openNotes")} sx={touchIconSx}><NotesOutlined /></IconButton>
            </Tooltip>}
          </Stack>}
        </Toolbar>
      )}
      <Box sx={{ height: READER_PROGRESS_HEIGHT, bgcolor: "divider" }}>
        <Box sx={{ height: "100%", width: `${safeProgress}%`, bgcolor: "primary.main", transition: "width 180ms ease" }} />
      </Box>
      <Menu
        anchorEl={moreAnchor}
        open={Boolean(moreAnchor) && !collapsed}
        onClose={closeMore}
        slotProps={{ paper: { sx: { minWidth: `calc(100vw - ${tokens.spacing[8]}px)`, maxWidth: `calc(100vw - ${tokens.spacing[8]}px)`, maxHeight: `calc(100dvh - ${tokens.spacing[8]}px)`, overflowY: "auto", overscrollBehavior: "contain" } } }}
      >
        {tableOfContentsAvailable && <MenuItem onClick={() => { closeMore(); onOpenTableOfContents(); }}>{resolvedTocLabel}</MenuItem>}
        {privateActions && (
          <MenuItem disabled={bookmarkBusy} onClick={() => { closeMore(); onToggleBookmark(); }}>{bookmarked ? t("reader.bookmarks.remove") : t("reader.bookmarks.add")}</MenuItem>
        )}
        {notesAvailable && <MenuItem onClick={() => { closeMore(); onOpenNotes(); }}>{resolvedNotesLabel}</MenuItem>}
      </Menu>
    </AppBar>
  );
}
