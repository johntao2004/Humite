// 公共首页只消费公开展示目录，管理入口不改变匿名数据可见范围。
// The public homepage consumes display-catalog data only; management links do not expand anonymous visibility.
import { useDeferredValue } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { usePermissions } from "../auth/permissions";
import { BookCardPresentation } from "../components/BookCardPresentation";
import { LibraryCatalogView, useCatalogInfiniteQuery } from "../components/LibraryCatalogView";
import type { DisplayBook } from "../domain/types";
import { useCatalogFilterParams } from "../hooks/useCatalogFilterParams";
import { useI18n } from "../i18n/I18nContext";

export function PublicLibraryPage() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { can } = usePermissions();
  const canQuery = !user || can("library.query");
  const filterParams = useCatalogFilterParams();
  const { query, categoryId, subjectCode, format, sort, activeCount } = filterParams;
  const deferredQuery = useDeferredValue(query);
  const {
    query: displayQuery,
    entries: bookEntries,
    items: books,
    loadNextPage,
    triggerRef,
    automaticLoadingSupported,
  } = useCatalogInfiniteQuery({
    queryKey: ["display-books", deferredQuery, categoryId, subjectCode, format, sort, user?.id ?? "anonymous", locale],
    enabled: canQuery,
    queryFn: ({ pageParam, signal }) => api.listDisplayBooks({
      q: deferredQuery.trim() || undefined,
      categoryId: categoryId || undefined,
      subjectCode: subjectCode || undefined,
      format: format === "ALL" ? undefined : format as "EPUB" | "PDF",
      sort,
      cursor: pageParam,
      limit: 36,
      signal,
    }),
  });

  return (
    <LibraryCatalogView
      sectionTitle={t("catalog.publicLibrary.sectionTitle")}
      canQuery={canQuery}
      filterParams={filterParams}
      entries={bookEntries}
      hasData={Boolean(displayQuery.data)}
      isPending={displayQuery.isPending}
      isError={displayQuery.isError}
      hasNextPage={Boolean(displayQuery.hasNextPage)}
      isFetchingNextPage={displayQuery.isFetchingNextPage}
      isFetchNextPageError={displayQuery.isFetchNextPageError}
      automaticLoadingSupported={automaticLoadingSupported}
      triggerRef={triggerRef}
      onLoadMore={loadNextPage}
      onRetryNextPage={() => void displayQuery.fetchNextPage()}
      summaryText={activeCount > 0 ? t("catalog.publicLibrary.summaryCount", { count: books.length }) : undefined}
      noQueryPermissionMessage={t("catalog.publicLibrary.noQueryPermission")}
      loadingLabel={t("catalog.publicLibrary.loadingLabel")}
      loadErrorMessage={t("catalog.publicLibrary.loadError")}
      nextPageErrorMessage={t("catalog.publicLibrary.nextPageError")}
      scrollHintText={t("catalog.publicLibrary.scrollHint")}
      emptyTitle={activeCount ? t("catalog.publicLibrary.emptyFiltered") : t("catalog.publicLibrary.emptyInitial")}
      renderBookCard={book => <PublicBookCard book={book} />}
    />
  );
}

function PublicBookCard({ book }: { book: DisplayBook }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const openDetails = () => navigate(`/library/books/${book.id}`, { state: { bookReturnTo: location.pathname + location.search } });
  return <BookCardPresentation book={book} onOpen={openDetails} onRead={openDetails} primaryActionLabel={t("catalog.publicLibrary.viewDetails")} />;
}
