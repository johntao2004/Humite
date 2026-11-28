import { overviewCardSx, overviewContentSpacing } from "./overviewCardLayout";
// 展示服务端周阅读统计与前周比较，加载或失败不可误显示为已确认零值。
// Presents server weekly reading totals/comparisons, keeping loading or failure distinct from confirmed zero values.
import { AccessTimeRounded } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Skeleton } from "@/ui/antd";
import { Stack } from "@/ui/primitives";
import { Typography } from "@/ui/primitives";
import type { WeeklyReadingStats } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import { tokens } from "../theme/tokens";
import { OverviewCardHeader } from "./OverviewCardHeader";

const metricLabelSx = {
  display: "block",
  fontSize: `${tokens.typography.fontSize.caption}px`,
  lineHeight: tokens.typography.lineHeight.caption,
};

const metricValueSx = {
  fontSize: {
    xs: `${tokens.typography.fontSize.titleSm}px`,
    sm: `${tokens.typography.fontSize.title}px`,
    lg: `${tokens.typography.fontSize.titleSm}px`,
    xl: `${tokens.typography.fontSize.title}px`,
  },
  fontWeight: tokens.typography.fontWeight.semibold,
  lineHeight: tokens.typography.lineHeight.titleLg,
  mt: `${tokens.spacing[1]}px`,
  overflowWrap: "anywhere",
};

export function ReadingStatsPanel({ stats, loading, error, today: serverToday }: {
  stats?: WeeklyReadingStats;
  today?: string;
  loading: boolean;
  error: boolean;
}) {
  const { t, locale } = useI18n();
  if (loading) return (
    <Box
      component="section"
      aria-labelledby="reading-time-title"
      sx={{
        ...overviewCardSx, height: "100%",
      }}
    >
      <OverviewCardHeader id="reading-time-title" icon={<AccessTimeRounded />}>{t("catalog.stats.title")}</OverviewCardHeader>
      <Box role="status" aria-label={t("catalog.stats.loadingAriaLabel")} sx={{ mt: overviewContentSpacing }}><Skeleton active paragraph={{ rows: 4 }} /></Box>
    </Box>
  );
  if (error) return <Box component="section" aria-labelledby="reading-time-title" sx={{ ...overviewCardSx, height: "100%" }}>
    <OverviewCardHeader id="reading-time-title" icon={<AccessTimeRounded />}>{t("catalog.stats.title")}</OverviewCardHeader>
    <Box sx={{ mt: overviewContentSpacing }}><Alert severity="warning">{t("catalog.stats.loadError")}</Alert></Box>
  </Box>;
  const days = stats?.days ?? [];
  const maximum = Math.max(1, ...days.map((day) => day.seconds));
  const today = serverToday ?? localDateKey(new Date());
  const todaySeconds = days.find(day => day.date === today)?.seconds ?? 0;
  const activeDays = days.filter(day => day.date <= today && day.seconds > 0).length;
  const activeDaysText = activeDays === 1
    ? t("catalog.stats.activeDaysOne", { count: activeDays })
    : t("catalog.stats.activeDaysOther", { count: activeDays });

  return (
    <Box
      component="section"
      aria-labelledby="reading-time-title"
      sx={{
        ...overviewCardSx, height: "100%",
      }}
    >
      <OverviewCardHeader id="reading-time-title" icon={<AccessTimeRounded />}>{t("catalog.stats.title")}</OverviewCardHeader>
      <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1.25fr) repeat(2, minmax(0, 1fr))", gap: `${tokens.spacing[3]}px`, mt: overviewContentSpacing, alignItems: "start" }}>
        <Box aria-label={t("catalog.stats.totalDurationAriaLabel")} sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" sx={metricLabelSx}>{t("catalog.stats.totalDurationLabel")}</Typography>
          <Typography component="div" sx={metricValueSx}>{formatDuration(stats?.totalSeconds ?? 0, locale)}</Typography>
        </Box>
        <Box aria-label={t("catalog.stats.todayDurationAriaLabel")} sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" sx={metricLabelSx}>{t("catalog.stats.todayDurationLabel")}</Typography>
          <Typography component="div" sx={metricValueSx}>{formatDuration(todaySeconds, locale)}</Typography>
        </Box>
        <Box aria-label={t("catalog.stats.activeDaysAriaLabel")} sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" sx={metricLabelSx}>{t("catalog.stats.activeDaysLabel")}</Typography>
          <Typography component="div" sx={metricValueSx}>{activeDaysText}</Typography>
        </Box>
      </Box>
      <Box component="figure" aria-label={t("catalog.stats.dailyChartAriaLabel")} sx={{ m: 0, mt: `${tokens.spacing[4]}px`, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: `${tokens.spacing[2]}px` }}>
        <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: `${tokens.spacing[1]}px` }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: `${tokens.typography.fontSize.caption}px` }}>{formatWeeklyComparison(stats?.totalSeconds ?? 0, stats?.previousWeekSeconds ?? 0, locale)}</Typography>
          {stats && <Typography variant="caption" color="text.secondary" sx={{ fontSize: `${tokens.typography.fontSize.caption}px`, whiteSpace: "nowrap" }}>{formatDateRange(stats.weekStart, stats.weekEnd, locale)}</Typography>}
        </Stack>
        <Box sx={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", columnGap: `${tokens.spacing[2]}px` }}>
          {days.map(day => (
            <Box key={day.date} title={`${day.date} · ${formatDuration(day.seconds, locale)}`} sx={{ minWidth: 0, minHeight: 0, display: "grid", gridTemplateRows: "auto minmax(24px, 1fr) auto", rowGap: "5px", textAlign: "center" }}>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: `${tokens.typography.fontSize.caption}px`, lineHeight: 1.25, opacity: day.seconds ? 0.9 : 0.55 }}>{day.seconds ? formatCompactDuration(day.seconds) : "0"}</Typography>
              <Box sx={{ minHeight: 0, display: "flex", alignItems: "flex-end", justifyContent: "center", borderBottom: "1px solid", borderColor: "divider" }}>
                {day.seconds > 0 && <Box data-reading-bar={day.date} sx={{
                  width: `${tokens.spacing[4]}px`, maxWidth: "100%", height: `${day.seconds / maximum * 100}%`, minHeight: `${tokens.spacing[1]}px`,
                  bgcolor: day.date === today ? "primary.main" : "secondary.main", borderRadius: `${tokens.radius.sm}px ${tokens.radius.sm}px 0 0`,
                }} />}
              </Box>
              <Typography variant="caption" color={day.date === today ? "primary.main" : "text.secondary"} sx={{ fontSize: `${tokens.typography.fontSize.caption}px`, lineHeight: 1.3, pt: `${tokens.spacing[1]}px`, fontWeight: day.date === today ? tokens.typography.fontWeight.semibold : tokens.typography.fontWeight.regular }}>{weekday(day.date, locale)}</Typography>
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

export function formatDuration(seconds: number, locale: AppLocale = getActiveLocale()): string {
  const minutes = Math.floor(seconds / 60);
  if (seconds > 0 && minutes === 0) return translate(locale, "catalog.stats.durationUnderOneMin");
  if (minutes < 60) return translate(locale, "catalog.stats.durationMinutes", { minutes });
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder
    ? translate(locale, "catalog.stats.durationHoursMinutes", { hours, minutes: remainder })
    : translate(locale, "catalog.stats.durationHours", { hours });
}

export function formatWeeklyComparison(currentSeconds: number, previousSeconds: number, locale: AppLocale = getActiveLocale()): string {
  if (previousSeconds <= 0) {
    return translate(locale, "catalog.stats.comparedUp", { percent: currentSeconds > 0 ? 100 : 0 });
  }
  const percentage = Math.round((currentSeconds - previousSeconds) / previousSeconds * 100);
  return percentage < 0
    ? translate(locale, "catalog.stats.comparedDown", { percent: Math.abs(percentage) })
    : translate(locale, "catalog.stats.comparedUp", { percent: percentage });
}

function formatCompactDuration(seconds: number): string {
  const minutes = Math.max(1, Math.floor(seconds / 60));
  if (seconds < 60) return "<1m";
  return minutes >= 60 ? `${(minutes / 60).toFixed(minutes % 60 === 0 ? 0 : 1)}h` : `${minutes}m`;
}

function weekday(value: string, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

function formatDateRange(start: string, end: string, locale: AppLocale): string {
  const format = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "UTC" });
  return `${format.format(new Date(`${start}T00:00:00Z`))}–${format.format(new Date(`${end}T00:00:00Z`))}`;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
