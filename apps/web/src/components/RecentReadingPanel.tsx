import { overviewCardSx, overviewContentSpacing } from "./overviewCardLayout";
import { BookCover } from "./BookCover";
import { Link } from "react-router-dom";
import { MenuBookRounded } from "@/ui/icons";
import { Box, Stack, Typography } from "@/ui/primitives";
import type { ReadingOverview } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import { tokens } from "../theme/tokens";
import { OverviewCardHeader } from "./OverviewCardHeader";
import { OverviewEmptyState } from "./OverviewEmptyState";

// EPUB CFI stores an exact position, not a trustworthy chapter number.
export function readingPositionLabel(locator: string, format: "EPUB" | "PDF", locale: AppLocale = getActiveLocale()): string {
  const page = format === "PDF" ? locator.match(/^pdf:page=([1-9]\d*)(?:&|$)/u)?.[1] : undefined;
  return page ? translate(locale, "catalog.recentReading.pdfPage", { page }) : translate(locale, "catalog.recentReading.savedPosition");
}

export function RecentReadingPanel({ items }: { items: ReadingOverview["recentReading"] }) {
  const { t, locale } = useI18n();
  return <Stack component="article" aria-labelledby="recent-reading-card-title" sx={{
    ...overviewCardSx,
    bgcolor: "secondary.dark", color: "common.white", border: 1, borderColor: "secondary.dark",
  }}>
    <OverviewCardHeader id="recent-reading-card-title" icon={<MenuBookRounded />} inverse>{t("catalog.recentReading.title")}</OverviewCardHeader>
    {items.length ? <Box component="ul" aria-label={t("catalog.recentReading.listAriaLabel")} sx={{ listStyle: "none", p: 0, m: 0, mt: overviewContentSpacing,
      display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gridAutoRows: `${tokens.spacing[16] - tokens.spacing[1]}px`, gap: `${tokens.spacing[3]}px`, minHeight: 0,
    }}>
      {items.map(({ book, position }) => {
        const positionLabel = readingPositionLabel(position.locator, book.format, locale);
        const percent = Math.round(Math.max(0, Math.min(1, position.progress)) * 100);
        return <Box component="li" key={book.id} sx={{ minWidth: 0, minHeight: 0, display: "flex" }}>
          <Box component={Link} to={`/reader/${book.id}`} aria-label={t("catalog.recentReading.continueAriaLabel", { title: book.title })} sx={{
            display: "flex", alignItems: "center", gap: `${tokens.spacing[4]}px`, flex: 1,
            minWidth: 0, minHeight: 0,
            color: "inherit", textDecoration: "none", borderRadius: `${tokens.radius.md}px`,
            "&:hover": { textDecoration: "underline" },
            "&:focus-visible": { outline: `${tokens.spacing[1] / 2}px solid ${tokens.color.semantic.textOnDark}`, outlineOffset: `${tokens.spacing[1]}px` },
          }}>
            <BookCover src={book.coverUrl} alt="" sx={{ width: `${tokens.layout.touchTarget}px` }} />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography component="span" variant="body1" noWrap title={book.title} sx={{ display: "block", fontWeight: tokens.typography.fontWeight.medium, lineHeight: 1.35, mb: `${tokens.spacing[1]}px` }}>{book.title}</Typography>
              <Typography variant="caption" noWrap title={positionLabel} sx={{ display: "block", opacity: 0.82 }}>
                {t("catalog.recentReading.progressSummary", { percent, position: positionLabel })}
              </Typography>
            </Box>
          </Box>
        </Box>;
      })}
    </Box> : <OverviewEmptyState titleId="currently-reading-title" title={t("catalog.recentReading.emptyTitle")} description={t("catalog.recentReading.emptyDescription")} inverse />}
  </Stack>;
}
