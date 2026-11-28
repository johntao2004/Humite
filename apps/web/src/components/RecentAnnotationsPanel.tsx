import { overviewCardSx, overviewContentSpacing } from "./overviewCardLayout";
// 只回顾当前用户的最新一条书籍批注；卡片链接携带精确定位，不展示“返回原文”操作标签。
// Reviews the current user's latest book annotation with exact locator linking and no return-to-text label.
import { Link } from "react-router-dom";
import { NotesOutlined } from "@/ui/icons";
import { Box, Stack, Typography } from "@/ui/primitives";
import { Skeleton } from "@/ui/antd";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import type { Annotation } from "../domain/types";
import { formatDate } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";
import { useEmptyStateCopy } from "../ui/empty-state-copy";
import { OverviewCardHeader } from "./OverviewCardHeader";
import { OverviewEmptyState } from "./OverviewEmptyState";
import { annotationNotePlainText } from "./AnnotationNoteMarkdown";

const annotationTimestamp = (annotation: Annotation) => Date.parse(annotation.updatedAt || annotation.createdAt);

export function RecentAnnotationsPanel({ embedded = false }: { embedded?: boolean }) {
  const { locale, t } = useI18n();
  const emptyCopy = useEmptyStateCopy();
  const { user } = useAuth();
  const annotationsQuery = useQuery({
    queryKey: ["annotations", "review", user?.id],
    queryFn: () => api.listAnnotations(),
    enabled: Boolean(user),
    refetchInterval: 15_000,
  });
  const latestAnnotation = useMemo(() => (annotationsQuery.data ?? [])
    .filter(annotation => annotation.type !== "BOOKMARK" && Boolean(annotation.quote?.trim() || annotation.note?.trim()))
    .sort((left, right) => annotationTimestamp(right) - annotationTimestamp(left) || right.id.localeCompare(left.id))[0] ?? null, [annotationsQuery.data]);

  if (!user) return null;

  const bookTitle = latestAnnotation?.bookTitle?.trim() || t("catalog.recentAnnotations.unknownBook");
  const quote = latestAnnotation?.quote?.trim() || "";
  const note = latestAnnotation?.note?.trim() ? annotationNotePlainText(latestAnnotation.note, locale) : "";
  const hasDistinctNote = Boolean(note && note !== quote);
  const locator = latestAnnotation?.locator?.trim();
  const href = latestAnnotation && locator ? `/reader/${encodeURIComponent(latestAnnotation.bookId)}?locator=${encodeURIComponent(locator)}` : undefined;
  const timestamp = latestAnnotation ? (latestAnnotation.updatedAt || latestAnnotation.createdAt) : "";
  const dateLabel = timestamp ? formatDate(timestamp, locale) : "";

  return <Box component="section" aria-labelledby="recent-annotations-title" sx={{
    ...overviewCardSx,
    mb: embedded ? 0 : { xs: `${tokens.spacing[12]}px`, md: `${tokens.spacing[16]}px` },
    ...(embedded ? { display: "flex", flexDirection: "column", minHeight: 0, height: "100%" } : {}),
  }}>
    <Box sx={{ flexShrink: 0 }}><OverviewCardHeader id="recent-annotations-title" icon={<NotesOutlined />}>{t("catalog.recentAnnotations.title")}</OverviewCardHeader></Box>
    {annotationsQuery.isPending ? <Box role="status" aria-label={t("catalog.recentAnnotations.loadingAriaLabel")} sx={{ mt: overviewContentSpacing }}><Skeleton active paragraph={{ rows: 3 }} /></Box>
      : annotationsQuery.isError ? <Stack sx={{ minHeight: `${tokens.spacing[20]}px`, alignItems: "flex-start", justifyContent: "center", mt: overviewContentSpacing }}>
        <Typography variant="body2" color="text.secondary">{t("catalog.recentAnnotations.loadError")}</Typography>
      </Stack>
      : !latestAnnotation ? <OverviewEmptyState title={emptyCopy.annotations} />
      : <Box component="article" aria-label={t("catalog.recentAnnotations.itemAriaLabel", { title: bookTitle })} sx={{ flex: 1, minWidth: 0, minHeight: 0, mt: overviewContentSpacing, display: "flex", flexDirection: "column" }}>
        <Box component={href ? Link : "div"} to={href} aria-label={href ? t("catalog.recentAnnotations.returnAriaLabel", { title: bookTitle }) : undefined} sx={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          color: "inherit",
          textDecoration: "none",
          borderRadius: `${tokens.radius.md}px`,
          ...(href ? { "&:hover .bk-annotation-book-title": { color: "primary.main" } } : {}),
          "&:focus-visible": {
            outline: `${tokens.spacing[1] / 2}px solid ${tokens.color.semantic.primary}`,
            outlineOffset: `${tokens.spacing[1]}px`,
          },
        }}>
          <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "flex-start", gap: `${tokens.spacing[3]}px`, overflow: "hidden" }}>
            {quote ? <>
              <Typography
                component="blockquote"
                variant="body2"
                title={quote}
                sx={{
                  m: 0,
                  pl: `${tokens.spacing[3]}px`,
                  borderLeft: "2px solid",
                  borderColor: "primary.main",
                  fontSize: `${tokens.typography.fontSize.bodySm}px`,
                  lineHeight: 1.65,
                  color: "text.primary",
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: hasDistinctNote ? 4 : 6,
                  overflow: "hidden",
                  overflowWrap: "anywhere",
                }}
              >
                {quote}
              </Typography>
              {hasDistinctNote && <Box
                sx={{
                  px: `${tokens.spacing[3]}px`,
                  py: `${tokens.spacing[2]}px`,
                  borderRadius: `${tokens.radius.md}px`,
                  bgcolor: "var(--color-surface-soft)",
                  minWidth: 0,
                }}
              >
                <Typography
                  variant="caption"
                  color="text.secondary"
                  title={note}
                  sx={{
                    display: "-webkit-box",
                    WebkitBoxOrient: "vertical",
                    WebkitLineClamp: 2,
                    overflow: "hidden",
                    overflowWrap: "anywhere",
                    fontSize: `${tokens.typography.fontSize.caption}px`,
                    lineHeight: 1.55,
                  }}
                >
                  {t("catalog.recentAnnotations.notePrefix", { note })}
                </Typography>
              </Box>}
            </> : <Typography
              variant="body2"
              title={note}
              sx={{
                pl: `${tokens.spacing[3]}px`,
                borderLeft: "2px solid",
                borderColor: "primary.main",
                fontSize: `${tokens.typography.fontSize.bodySm}px`,
                lineHeight: 1.65,
                color: "text.primary",
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: 6,
                overflow: "hidden",
                overflowWrap: "anywhere",
              }}
            >
              {t("catalog.recentAnnotations.notePrefix", { note })}
            </Typography>}
          </Box>
          <Stack
            direction="row"
            sx={{
              mt: "auto",
              pt: `${tokens.spacing[3]}px`,
              borderTop: "1px solid",
              borderColor: "divider",
              alignItems: "center",
              justifyContent: "space-between",
              gap: `${tokens.spacing[2]}px`,
              minWidth: 0,
              flexShrink: 0,
            }}
          >
            <Typography
              component="h3"
              variant="body2"
              noWrap
              title={bookTitle}
              className="bk-annotation-book-title"
              sx={{
                minWidth: 0,
                flex: 1,
                fontFamily: tokens.typography.fontFamily.body,
                fontSize: `${tokens.typography.fontSize.bodySm}px`,
                lineHeight: 1.4,
                fontWeight: tokens.typography.fontWeight.semibold,
                color: "text.primary",
                transition: "color 150ms ease",
              }}
            >
              {bookTitle}
            </Typography>
            {(!href || dateLabel) && <Typography
              component="span"
              variant="caption"
              sx={{
                flexShrink: 0,
                whiteSpace: "nowrap",
                fontSize: `${tokens.typography.fontSize.caption}px`,
                color: "var(--color-text-muted)",
              }}
            >
              {href ? dateLabel : t("catalog.recentAnnotations.missingLocator")}
            </Typography>}
          </Stack>
        </Box>
      </Box>}
  </Box>;
}
