import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Skeleton } from "../ui/antd";
import { Stack } from "../ui/primitives";
import { useFeedback } from "../ui/notifications";
import { BookMetadataEditor } from "../components/BookMetadataEditor";
import { PageBackAction, PageContainer, PageHeader } from "../components/PageHeader";
import { UploadMetadataEditor } from "../components/UploadMetadataEditor";
import { useI18n } from "../i18n/I18nContext";

// 已入库编辑和上传校对共用页面壳及表单。
/** One page shell and one form for stored books and upload review. */
export function MetadataEditPage() {
  const { t } = useI18n();
  const { uploadId, bookId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const fromDetail = !uploadId && location.state?.bookDetailReturnTo === `/library/books/${bookId}`;
  const catalogReturnTo = typeof location.state?.bookReturnTo === "string" && /^\/library(?:\/all)?(?:[?#]|$)/.test(location.state.bookReturnTo) ? location.state.bookReturnTo : "/library/all";
  const returnTo = fromDetail ? `/library/books/${bookId}` : catalogReturnTo;
  const onReturn = () => navigate(returnTo, { state: { bookReturnTo: location.state?.bookReturnTo } });
  return <PageContainer>
    <PageHeader back={<PageBackAction inline onClick={onReturn}>{fromDetail ? t("metadata.edit.backToDetail") : t("metadata.edit.backToLibrary")}</PageBackAction>} title={t("metadata.edit.title")} />
    {uploadId ? <UploadMetadataEditor key={uploadId} returnTo={catalogReturnTo} /> : <SavedBookEditor key={bookId} bookId={bookId} onSaved={() => navigate(`/library/books/${encodeURIComponent(bookId)}`, { replace: true, state: { bookReturnTo: catalogReturnTo } })} />}
  </PageContainer>;
}

function SavedBookEditor({ bookId, onSaved }: { bookId: string; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const feedback = useFeedback();
  const query = useQuery({
    queryKey: ["book", bookId, user?.id, locale],
    queryFn: () => api.getBook(bookId),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === bookId && previousQuery?.queryKey[2] === user?.id ? previousData : undefined,
  });
  if (query.isPending) return <Skeleton active />;
  if (query.isError) return <Stack spacing={2}><Alert severity="error">{t("metadata.edit.loadError")}</Alert><Button onClick={() => void query.refetch()}>{t("common.retry")}</Button></Stack>;
  return <BookMetadataEditor book={query.data} onClose={onSaved}
    onCompleted={message => feedback?.success({ title: message })}
    onSavedImmediately={message => feedback?.success({ title: message })}
    onSaveFailed={message => feedback?.error({ title: message, duration: 0 })} />;
}
