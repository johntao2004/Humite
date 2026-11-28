import { useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { usePermissions } from "../auth/permissions";
import { BookCatalogEmptyState } from "../components/BookCatalogEmptyState";
import { BooklistFormDialog } from "../components/BooklistFormDialog";
import { ArticleCollectionGrid, BooklistSection } from "../components/CatalogDiscoveryCards";
import { CatalogSection } from "../components/CatalogSection";
import { PageContainer, PageHeader } from "../components/PageHeader";
import { articleCollections } from "../features/article-collections/api";
import { ArticleCollectionFormDialog } from "../features/article-collections/ArticleCollectionFormDialog";
import { tokens } from "../theme/tokens";
import { useI18n } from "../i18n/I18nContext";
import { Tabs } from "@/ui/antd";
import { Button } from "@/ui/buttons";
import { Alert, CircularProgress } from "@/ui/feedback";
import { Snackbar, Stack, Typography } from "@/ui/primitives";
import { useEmptyStateCopy } from "../ui/empty-state-copy";
import { RequestErrorPage } from "./HttpErrorPage";

type DiscoverTab = "all" | "booklists" | "collections";

export function DiscoverPage() {
  const { t, locale } = useI18n();
  const emptyCopy = useEmptyStateCopy();
  const { user, ready } = useAuth();
  const { can, canVisit } = usePermissions();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [createBooklistOpen, setCreateBooklistOpen] = useState(false);
  const [createCollectionOpen, setCreateCollectionOpen] = useState(false);
  const [notice, setNotice] = useState("");

  const canViewBooklists = !user || canVisit("/booklists");
  const canViewCollections = Boolean(user && can("articles.collections.view"));
  const canCreateBooklist = Boolean(user && canViewBooklists && can("booklists.edit"));
  const canCreateCollection = Boolean(user && canViewCollections && can("articles.collections.edit"));

  const rawTab = params.get("tab");
  const activeTab: DiscoverTab =
    rawTab === "collections" && canViewCollections
      ? "collections"
      : rawTab === "booklists" && canViewBooklists
        ? "booklists"
        : "all";

  const tabs: Array<{ key: DiscoverTab; label: string }> = [
    { key: "all", label: t("catalog.discover.tabs.all") },
    ...(canViewBooklists ? [{ key: "booklists" as const, label: t("catalog.discover.tabs.booklists") }] : []),
    ...(canViewCollections ? [{ key: "collections" as const, label: t("catalog.discover.tabs.collections") }] : []),
  ];

  const selectTab = (nextTab: DiscoverTab) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (nextTab === "all") next.delete("tab");
      else next.set("tab", nextTab);
      return next;
    }, { replace: true });
  };

  const showBooklists = canViewBooklists && (activeTab === "all" || activeTab === "booklists");
  const showCollections = canViewCollections && (activeTab === "all" || activeTab === "collections");

  const audienceKey = user?.id ?? "anonymous";
  const booklistsQuery = useQuery({
    queryKey: ["booklists", audienceKey, "", locale],
    queryFn: ({ signal }) => api.listBooklists({ signal }),
    enabled: ready && canViewBooklists,
  });

  const collectionsQuery = useQuery({
    queryKey: ["article-collections", user?.id, locale],
    queryFn: ({ signal }) => articleCollections.list({ signal }),
    enabled: ready && canViewCollections,
  });

  const allBooklists = booklistsQuery.data?.items ?? [];
  const mineBooklists = useMemo(
    () => (user ? allBooklists.filter((booklist) => booklist.ownedByViewer && booklist.visibility === "PRIVATE") : []),
    [allBooklists, user],
  );
  const familyBooklists = useMemo(
    () => (user ? allBooklists.filter((booklist) => booklist.visibility === "MEMBERS") : []),
    [allBooklists, user],
  );
  const publicBooklists = useMemo(
    () => allBooklists.filter((booklist) => booklist.visibility === "PUBLIC"),
    [allBooklists],
  );

  const allCollections = collectionsQuery.data?.items ?? [];
  const mineCollections = useMemo(
    () => allCollections.filter((collection) => collection.ownedByViewer && collection.visibility === "PRIVATE"),
    [allCollections],
  );
  const sharedCollections = useMemo(
    () => allCollections.filter((collection) => collection.visibility === "MEMBERS"),
    [allCollections],
  );

  if (!canViewBooklists && !canViewCollections) return null;

  const booklistsFailed = showBooklists && booklistsQuery.isError && !booklistsQuery.data;
  const collectionsFailed = showCollections && collectionsQuery.isError && !collectionsQuery.data;
  if (
    (showBooklists || showCollections)
    && (!showBooklists || booklistsFailed)
    && (!showCollections || collectionsFailed)
  ) {
    const primaryError = booklistsFailed ? booklistsQuery.error : collectionsQuery.error;
    const retrying = (showBooklists && booklistsQuery.isFetching) || (showCollections && collectionsQuery.isFetching);
    return (
      <RequestErrorPage
        error={primaryError}
        retrying={retrying}
        onRetry={() => {
          if (showBooklists) void booklistsQuery.refetch();
          if (showCollections) void collectionsQuery.refetch();
        }}
      />
    );
  }

  const returnTo = `${location.pathname}${location.search}`;
  const headerAction = (canCreateBooklist || canCreateCollection) ? (
    <Stack direction="row" sx={{ gap: 1, flexWrap: "nowrap", alignItems: "center" }}>
      {canCreateBooklist ? (
        <Button variant="contained" size="small" sx={{ whiteSpace: "nowrap" }} onClick={() => setCreateBooklistOpen(true)}>
          {t("catalog.discover.createBooklist")}
        </Button>
      ) : null}
      {canCreateCollection ? (
        <Button
          variant={canCreateBooklist ? "outlined" : "contained"}
          size="small"
          sx={{ whiteSpace: "nowrap" }}
          onClick={() => setCreateCollectionOpen(true)}
        >
          {t("catalog.discover.createCollection")}
        </Button>
      ) : null}
    </Stack>
  ) : undefined;

  return (
    <PageContainer>
      <PageHeader title={t("catalog.discover.title")} action={headerAction} />

      <Tabs
        activeKey={activeTab}
        onChange={(nextKey) => selectTab(nextKey as DiscoverTab)}
        aria-label={t("catalog.discover.tabsAriaLabel")}
        items={tabs.map((tab) => ({ key: tab.key, label: tab.label }))}
      />

      <Stack sx={{ gap: { xs: "28px", md: `${tokens.spacing[16]}px` } }}>
        {showBooklists ? (
          booklistsQuery.isPending ? (
            <Stack role="status" aria-label={t("catalog.discover.loadingBooklistsAriaLabel")} sx={{ alignItems: "center", py: `${tokens.spacing[12]}px` }}>
              <CircularProgress />
              <Typography color="text.secondary" sx={{ mt: 2 }}>{t("catalog.discover.loadingBooklistsText")}</Typography>
            </Stack>
          ) : booklistsQuery.isError ? (
            <Alert severity="error" action={<Button color="inherit" onClick={() => void booklistsQuery.refetch()}>{t("common.retry")}</Button>}>
              {t("catalog.discover.booklistsLoadError")}
            </Alert>
          ) : (
            <Stack sx={{ gap: { xs: "28px", md: `${tokens.spacing[16]}px` } }}>
              {user ? <BooklistSection title={t("catalog.discover.myBooklists")} items={mineBooklists} emptyTitle={emptyCopy.booklists} /> : null}
              {user ? <BooklistSection title={t("catalog.discover.familyBooklists")} items={familyBooklists} emptyTitle={t("catalog.discover.familyBooklistsEmpty")} /> : null}
              <BooklistSection title={t("catalog.discover.publicBooklists")} items={publicBooklists} emptyTitle={t("catalog.discover.publicBooklistsEmpty")} />
            </Stack>
          )
        ) : null}

        {showCollections ? (
          collectionsQuery.isPending ? (
            <Stack role="status" aria-label={t("catalog.discover.loadingCollectionsAriaLabel")} sx={{ alignItems: "center", py: `${tokens.spacing[12]}px` }}>
              <CircularProgress />
            </Stack>
          ) : collectionsQuery.isError ? (
            <Alert severity="error" action={<Button color="inherit" onClick={() => void collectionsQuery.refetch()}>{t("common.retry")}</Button>}>
              {t("catalog.discover.collectionsLoadError")}
            </Alert>
          ) : (
            <Stack sx={{ gap: { xs: "24px", md: `${tokens.spacing[10]}px` } }}>
              <CatalogSection title={t("catalog.discover.myPrivateCollections")}>
                {mineCollections.length ? (
                  <ArticleCollectionGrid items={mineCollections} returnTo={returnTo} />
                ) : (
                  <BookCatalogEmptyState title={t("catalog.discover.myPrivateCollectionsEmpty")} />
                )}
              </CatalogSection>
              <CatalogSection title={t("catalog.discover.sharedCollections")}>
                {sharedCollections.length ? (
                  <ArticleCollectionGrid items={sharedCollections} returnTo={returnTo} />
                ) : (
                  <BookCatalogEmptyState title={t("catalog.discover.sharedCollectionsEmpty")} />
                )}
              </CatalogSection>
            </Stack>
          )
        ) : null}
      </Stack>

      {canCreateBooklist ? (
        <BooklistFormDialog
          open={createBooklistOpen}
          onClose={() => setCreateBooklistOpen(false)}
          onSaved={(_booklist, message) => {
            setCreateBooklistOpen(false);
            setNotice(message);
            void queryClient.invalidateQueries({ queryKey: ["booklists"] });
          }}
        />
      ) : null}

      {canCreateCollection ? (
        <ArticleCollectionFormDialog
          open={createCollectionOpen}
          onClose={() => setCreateCollectionOpen(false)}
          onSaved={(collection, message) => {
            setCreateCollectionOpen(false);
            setNotice(message);
            void queryClient.invalidateQueries({ queryKey: ["article-collections"] });
            const from = new URLSearchParams({ from: returnTo });
            navigate(
              { pathname: `/article-collections/${encodeURIComponent(collection.id)}`, search: `?${from.toString()}` },
              { state: { returnTo } },
            );
          }}
        />
      ) : null}

      <Snackbar open={Boolean(notice)} autoHideDuration={4200} onClose={() => setNotice("")} message={notice} />
    </PageContainer>
  );
}
