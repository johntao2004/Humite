import { usePermissions } from "../auth/permissions";
import { overviewCardSx, overviewContentSpacing } from "../components/overviewCardLayout";
import { BookCover } from "../components/BookCover";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api } from "../api/client";
import { Skeleton } from "@/ui/antd";
import { AutoAwesomeOutlined } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Box, Stack, Typography } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { PageContainer, PageHeader } from "../components/PageHeader";
import { OverviewCardHeader } from "../components/OverviewCardHeader";
import { OverviewEmptyState } from "../components/OverviewEmptyState";
import { RecentReadingPanel } from "../components/RecentReadingPanel";
import { ReadingStatsPanel } from "../components/ReadingStatsPanel";
import { RecentAnnotationsPanel } from "../components/RecentAnnotationsPanel";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

// Reading overview has its own authenticated route, independent of catalog filters.
export function LibraryOverviewPage() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const overviewQuery = useQuery({
    queryKey: ["books", "overview", { userId: user?.id, locale }],
    queryFn: ({ signal }) => api.getReadingOverview(signal),
    enabled: Boolean(user),
    refetchInterval: 15_000,
  });
  if (!user) return null;
  const featured = overviewQuery.data?.featuredBook;
  return <PageContainer>
    <PageHeader title={t("catalog.overview.title")} action={<Button component={Link} to="/library">{t("catalog.overview.allBooksButton")}</Button>} />
    {overviewQuery.isError && !overviewQuery.data ? <Alert severity="error" action={<Button onClick={() => void overviewQuery.refetch()}>{t("common.retry")}</Button>}>{t("catalog.overview.loadError")}</Alert> : (
        <Box
          id="library-overview"
          component="section"
          aria-label={t("catalog.overview.title")}
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "minmax(0, 1fr)",
              sm: "repeat(2, minmax(0, 1fr))",
              lg: "repeat(4, minmax(0, 1fr))",
            },
            // 宽屏单行布局中卡片保持等高，包括加载与空状态。
            // Keep equal card heights in the wide, single-row layout,
            // including loading and empty states.
            gridAutoRows: `${tokens.spacing[20] * 4}px`,
            gap: { xs: `${tokens.spacing[4]}px`, sm: `${tokens.spacing[5]}px` },
            mb: { xs: `${tokens.spacing[6]}px`, md: `${tokens.spacing[8]}px` },
            alignItems: "stretch",
            "& .bk-typography-h4": {
              fontSize: { xs: `${tokens.typography.fontSize.titleSm}px`, sm: `${tokens.typography.fontSize.title}px` },
              lineHeight: tokens.typography.lineHeight.titleLg,
            },
          }}
        >
          {overviewQuery.isPending ? Array.from({ length: 4 }, (_, index) => (
            <Box key={index} role="status" aria-label={t("catalog.overview.loadingAriaLabel")} sx={overviewCardSx}>
              <Skeleton active paragraph={{ rows: 4 }} />
            </Box>
          )) : <>
              <Box
                component="article"
                aria-labelledby="featured-book-title"
                sx={{
                  ...overviewCardSx,
                  gridColumn: { sm: 1 },
                  gridRow: { sm: 1 },
                }}
              >
                <OverviewCardHeader id="featured-card-title" icon={<AutoAwesomeOutlined />}>{t("catalog.overview.featuredTitle")}</OverviewCardHeader>
                {featured ? <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: {
                      xs: "minmax(0, 0.9fr) minmax(0, 1.1fr)",
                      sm: `minmax(0, min(42%, ${tokens.spacing[20] * 2}px)) minmax(0, 1fr)`,
                      lg: `minmax(0, min(42%, ${tokens.spacing[16] * 2 + tokens.spacing[4]}px)) minmax(0, 1fr)`,
                    },
                    gap: { xs: `${tokens.spacing[4]}px`, sm: `${tokens.spacing[5]}px`, lg: `${tokens.spacing[4]}px` },
                    flex: 1,
                    minHeight: 0,
                    mt: overviewContentSpacing,
                  }}
                >
                  <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "flex-start", minWidth: 0, minHeight: 0, containerType: "size" }}>
                    <BookCover src={featured.coverUrl} alt={t("catalog.overview.featuredCoverAlt", { title: featured.title })} loading="eager" fetchPriority="high" sx={{ width: "min(100cqw, calc(100cqh * 3 / 4))" }} />
                  </Box>
                  <Stack sx={{ minWidth: 0, minHeight: 0, alignItems: "stretch" }}>
                    <Typography id="featured-book-title" variant="h4" component="h3" title={featured.title} sx={{ overflowWrap: "anywhere", display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 3, overflow: "hidden", fontWeight: tokens.typography.fontWeight.semibold }}>{featured.title}</Typography>
                    <Typography variant="body1" color="text.secondary" noWrap sx={{ mt: `${tokens.spacing[2]}px` }}>{featured.author}</Typography>
                    <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px`, mt: "auto", pt: `${tokens.spacing[3]}px` }}>
                      <Button fullWidth variant="contained" disabled={!can("reader.read")} onClick={() => navigate(`/reader/${featured.id}`)}>{t("catalog.overview.featuredAction")}</Button>
                    </Stack>
                  </Stack>
                </Box> : <OverviewEmptyState titleId="featured-book-title" title={t("catalog.overview.featuredEmpty")} />}
              </Box>

              <Box sx={{ minWidth: 0, gridColumn: { sm: 1, lg: 3 }, gridRow: { sm: 2, lg: 1 }, display: "flex", "& > *": { flex: 1 } }}>
                <RecentAnnotationsPanel embedded />
              </Box>

            <Box sx={{ minWidth: 0, gridColumn: { sm: 2 }, gridRow: { sm: 1 }, display: "flex", "& > *": { flex: 1 } }}>
              <ReadingStatsPanel stats={overviewQuery.data?.stats} today={overviewQuery.data?.today} loading={overviewQuery.isPending} error={overviewQuery.isError} />
            </Box>
            <Box sx={{ minWidth: 0, gridColumn: { sm: 2, lg: 4 }, gridRow: { sm: 2, lg: 1 }, display: "flex", "& > *": { flex: 1 } }}>
              <RecentReadingPanel items={overviewQuery.data?.recentReading ?? []} />
            </Box>
          </>}
        </Box>
    )}
  </PageContainer>;
}
