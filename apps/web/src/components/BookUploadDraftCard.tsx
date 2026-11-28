import { BookCardPresentation } from "./BookCardPresentation";
import type { BookUpload } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";

/** A review-only upload card; staged content never becomes a readable catalog book. */
export function BookUploadDraftCard({ upload, onOpen, onDelete }: { upload: BookUpload; onOpen: () => void; onDelete: () => void }) {
  const { t } = useI18n();
  const metadata = upload.draftMetadata ?? upload.detectedMetadata;
  const title = metadata?.title.trim() || upload.originalFilename.replace(/\.[^.]+$/, "") || upload.originalFilename;
  const author = metadata?.authors.filter(Boolean).join(" / ") || t("catalog.library.draftAuthorPending");

  return <BookCardPresentation
    book={{ id: upload.id, title, author, coverUrl: upload.coverUrl }}
    status={t("catalog.library.draftStatus")}
    onOpen={onOpen}
    showReadAction={false}
    actions={[
      { label: t("catalog.library.draftCompleteAction"), onClick: onOpen },
      { label: t("catalog.library.draftDeleteAction"), danger: true, onClick: onDelete },
    ]}
  />;
}
