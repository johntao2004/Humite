import { lazy, Suspense } from 'react';
import { AppLoading } from '../components/AppLoading';
import { PageBackAction, PageContainer, PageHeader } from '../components/PageHeader';
import { useI18n } from '../i18n/I18nContext';
import { useSiteSettingsQuery } from '../site/site-settings';
import { Skeleton } from '../ui/antd';
import { Button } from '../ui/buttons';
import { Alert } from '../ui/feedback';
import { Stack } from '../ui/primitives';

const Experience = lazy(() => import('./MingLibraryExperience').then(module => ({default: module.MingLibraryExperience})));

export function VirtualLibraryRoute() {
  const { t } = useI18n();
  const query = useSiteSettingsQuery(true);
  // 每次进入都确认开关；Revalidate on entry, including when cached or offline.
  const verified = query.isSuccess && query.isFetchedAfterMount;

  if (query.isError) return <PageContainer><PageBackAction to="/library">{t("catalog.virtualLibrary.backToLibrary")}</PageBackAction><Stack spacing={2}>
    <Alert severity="error">{t("catalog.virtualLibrary.statusError")}</Alert>
    <Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>
  </Stack></PageContainer>;
  if (!verified || !query.data) return <PageContainer><PageBackAction to="/library">{t("catalog.virtualLibrary.backToLibrary")}</PageBackAction><div role="status" aria-label={t("catalog.virtualLibrary.checkingStatusAriaLabel")}><Skeleton active /></div></PageContainer>;
  if (!query.data.virtualLibraryEnabled) return <PageContainer>
    <PageHeader back={<PageBackAction inline to="/library">{t("catalog.virtualLibrary.backToLibrary")}</PageBackAction>} title={t("catalog.virtualLibrary.disabledTitle")} />
  </PageContainer>;
  return <Suspense fallback={<AppLoading label={t("catalog.virtualLibrary.enteringLoading")} />}><Experience /></Suspense>;
}
