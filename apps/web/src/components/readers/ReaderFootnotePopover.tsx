// 以悬浮窗或移动端底部抽屉形式在阅读原文旁就地展示注释与参考文献，避免跳转文末后丢失阅读位置。
// Displays footnotes and references in an inline floating popover (or bottom sheet on mobile) beside the citation without jumping away.
import { CircularProgress } from "@/ui/feedback";
import { CloseRounded } from "@/ui/icons";
import { Box, Popover, Stack, Typography } from "@/ui/primitives";
import { useEffect, useEffectEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { useIsMobileViewport } from "../../hooks/useIsMobileViewport";
import { useI18n } from "../../i18n/I18nContext";
import { tokens } from "../../theme/tokens";

export interface ReaderFootnotePopoverData {
  marker: string;
  kind?: "footnote" | "reference";
  paragraphs?: readonly string[];
  loading?: boolean;
}

interface ReaderFootnotePopoverProps {
  open: boolean;
  onClose: () => void;
  onReturnFocus?: () => void;
  anchorEl?: HTMLElement | null;
  anchorPosition?: { left: number; top: number };
  placement?: "ABOVE" | "BELOW";
  footnote: ReaderFootnotePopoverData | null;
  theme: { background: string; foreground: string; muted: string };
  fontFamily?: string;
}

function stopReaderEvent(event: SyntheticEvent) {
  event.stopPropagation();
}

/** Floating popover on desktop and bottom sheet on mobile showing a footnote or bibliography entry. */
export function ReaderFootnotePopover({
  open,
  onClose,
  onReturnFocus,
  anchorEl,
  anchorPosition,
  placement = "BELOW",
  footnote,
  theme,
  fontFamily,
}: ReaderFootnotePopoverProps) {
  const { t } = useI18n();
  const isMobile = useIsMobileViewport();
  const visible = open && Boolean(footnote);
  const isDark = theme.background === tokens.color.semantic.surfaceDark;
  const surfaceBackground = isDark ? tokens.color.semantic.surfaceDarkRaised : theme.background;
  const borderColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(42, 39, 34, 0.14)";
  const boxShadow = isDark ? "0 12px 32px rgba(0, 0, 0, 0.45)" : tokens.shadow.popover;
  const backdropColor = isDark ? "rgba(0, 0, 0, 0.48)" : "rgba(26, 23, 20, 0.28)";
  const markerLabel = footnote?.marker?.trim() || t("reader.footnotes.defaultMarker");
  const isReference = footnote?.kind === "reference";
  const dialogLabel = isReference
    ? t("reader.footnotes.referenceDialogAriaLabel", { marker: markerLabel })
    : t("reader.footnotes.dialogAriaLabel", { marker: markerLabel });
  const headingText = isReference
    ? t("reader.footnotes.referenceTitle", { marker: markerLabel })
    : t("reader.footnotes.title", { marker: markerLabel });
  const paragraphs = footnote?.paragraphs?.filter((item) => item.trim().length > 0) ?? [];

  const handleClose = () => {
    onClose();
    if (onReturnFocus) onReturnFocus();
    else if (anchorEl?.isConnected) anchorEl.focus({ preventScroll: true });
  };
  const handleEscapeClose = useEffectEvent(handleClose);

  useEffect(() => {
    if (!visible || !isMobile) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      handleEscapeClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isMobile, visible]);

  const content = (
    <Box
      onClick={stopReaderEvent}
      onMouseDown={stopReaderEvent}
      onMouseUp={stopReaderEvent}
      onPointerDown={stopReaderEvent}
      onTouchStart={stopReaderEvent}
      onTouchEnd={stopReaderEvent}
      sx={{
        display: "flex",
        flexDirection: "column",
        flex: "1 1 auto",
        minHeight: 0,
        maxHeight: "inherit",
        boxSizing: "border-box",
        px: isMobile ? `${tokens.spacing[5]}px` : `${tokens.spacing[4]}px`,
        pt: isMobile ? `${tokens.spacing[2]}px` : "10px",
        pb: isMobile ? `calc(${tokens.spacing[4]}px + env(safe-area-inset-bottom, 0px))` : `${tokens.spacing[3]}px`,
      }}
    >
      {isMobile && (
        <Box
          aria-hidden
          sx={{
            width: 36,
            height: 4,
            borderRadius: 999,
            bgcolor: borderColor,
            mx: "auto",
            mb: `${tokens.spacing[1]}px`,
            flexShrink: 0,
          }}
        />
      )}
      <Stack
        direction="row"
        sx={{
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "space-between",
          gap: `${tokens.spacing[2]}px`,
          pb: "6px",
          mb: `${tokens.spacing[2]}px`,
          borderBottom: `1px solid ${borderColor}`,
        }}
      >
        <Typography
          component="span"
          variant="body2"
          sx={{
            minWidth: 0,
            color: tokens.color.semantic.primary,
            fontWeight: tokens.typography.fontWeight.semibold,
            fontSize: tokens.typography.fontSize.caption,
            lineHeight: tokens.typography.lineHeight.caption,
          }}
        >
          {headingText}
        </Typography>
        <Box
          component="button"
          type="button"
          aria-label={t("reader.footnotes.closeAriaLabel")}
          onClick={handleClose}
          sx={{
            position: "relative",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 24,
            height: 24,
            p: 0,
            border: 0,
            borderRadius: `${tokens.radius.sm}px`,
            bgcolor: "transparent",
            color: theme.muted,
            cursor: "pointer",
            flexShrink: 0,
            mr: `-${tokens.spacing[1]}px`,
            "&::after": {
              content: '""',
              position: "absolute",
              inset: -6,
            },
            "&:hover": {
              color: theme.foreground,
              bgcolor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(42, 39, 34, 0.06)",
            },
            "&:focus-visible": {
              color: theme.foreground,
              outline: `2px solid ${tokens.color.semantic.focus}`,
              outlineOffset: 1,
            },
          }}
        >
          <CloseRounded sx={{ fontSize: 14 }} />
        </Box>
      </Stack>
      <Box
        aria-live="polite"
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          overscrollBehavior: "contain",
          WebkitOverflowScrolling: "touch",
          userSelect: "text",
          WebkitUserSelect: "text",
          pr: `${tokens.spacing[1]}px`,
        }}
      >
        {footnote?.loading ? (
          <Stack direction="row" sx={{ alignItems: "center", gap: `${tokens.spacing[2]}px`, py: `${tokens.spacing[2]}px` }}>
            <CircularProgress size={18} />
            <Typography variant="body2" sx={{ color: theme.muted }}>
              {t("reader.footnotes.loading")}
            </Typography>
          </Stack>
        ) : paragraphs.length > 0 ? (
          <Stack spacing={1.25}>
            {paragraphs.map((paragraph, index) => (
              <Typography
                key={index}
                component="p"
                sx={{
                  m: 0,
                  color: theme.foreground,
                  fontFamily: fontFamily || tokens.typography.fontFamily.display,
                  fontSize: tokens.typography.fontSize.body,
                  lineHeight: 1.7,
                  overflowWrap: "anywhere",
                  wordBreak: "break-word",
                }}
              >
                {paragraph}
              </Typography>
            ))}
          </Stack>
        ) : (
          <Typography variant="body2" sx={{ color: theme.muted, py: `${tokens.spacing[1]}px` }}>
            {t("reader.footnotes.unavailable")}
          </Typography>
        )}
      </Box>
    </Box>
  );

  if (isMobile) {
    if (!visible || typeof document === "undefined") return null;
    return createPortal(
      <Box
        onClick={(event: SyntheticEvent) => {
          event.stopPropagation();
          handleClose();
        }}
        onMouseDown={stopReaderEvent}
        onMouseUp={stopReaderEvent}
        onPointerDown={stopReaderEvent}
        onTouchStart={stopReaderEvent}
        onTouchEnd={stopReaderEvent}
        sx={{
          position: "fixed",
          inset: 0,
          zIndex: 1400,
          bgcolor: backdropColor,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
        }}
      >
        <Box
          role="dialog"
          aria-modal="true"
          aria-label={dialogLabel}
          data-footnote-presentation="sheet"
          onClick={stopReaderEvent}
          onMouseDown={stopReaderEvent}
          onMouseUp={stopReaderEvent}
          onPointerDown={stopReaderEvent}
          onTouchStart={stopReaderEvent}
          onTouchEnd={stopReaderEvent}
          sx={{
            width: "100%",
            maxWidth: "var(--app-viewport-width, 100vw)",
            maxHeight: `min(72dvh, calc(var(--app-viewport-height, 100dvh) - env(safe-area-inset-top, 0px) - ${tokens.spacing[6]}px))`,
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            bgcolor: surfaceBackground,
            color: theme.foreground,
            borderTop: `1px solid ${borderColor}`,
            borderRadius: `${tokens.radius.xl}px ${tokens.radius.xl}px 0 0`,
            boxShadow,
            overflow: "hidden",
          }}
        >
          {content}
        </Box>
      </Box>,
      document.body,
    );
  }

  return (
    <Popover
      open={visible}
      onClose={onClose}
      anchorEl={anchorEl}
      anchorPosition={anchorPosition}
      anchorOrigin={anchorPosition ? undefined : { vertical: "bottom", horizontal: "left" }}
      transformOrigin={anchorPosition ? { vertical: placement === "ABOVE" ? "bottom" : "top", horizontal: "left" } : { vertical: "top", horizontal: "left" }}
      marginThreshold={tokens.spacing[2]}
      aria-label={dialogLabel}
      slotProps={{
        paper: {
          sx: {
            width: `min(380px, calc(var(--app-viewport-width, 100vw) - ${tokens.spacing[4]}px))`,
            maxWidth: `calc(var(--app-viewport-width, 100vw) - ${tokens.spacing[4]}px)`,
            maxHeight: `min(50dvh, calc(var(--app-viewport-height, 100dvh) - ${tokens.spacing[4]}px))`,
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            p: 0,
            bgcolor: surfaceBackground,
            color: theme.foreground,
            border: `1px solid ${borderColor}`,
            borderRadius: `${tokens.radius.lg}px`,
            boxShadow,
            overflow: "hidden",
          },
        },
      }}
    >
      {content}
    </Popover>
  );
}
