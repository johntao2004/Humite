// 加载可编辑书单并提交单本书加入操作，保存结果通过查询缓存刷新传播。
// Loads editable booklists and submits a book addition, propagating results through query refreshes.
import { EmptyState } from "../ui/empty-state";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { CircularProgress } from "@/ui/feedback";
import { Dialog } from "@/ui/overlays";
import { DialogActions } from "@/ui/overlays";
import { DialogContent } from "@/ui/overlays";
import { DialogTitle } from "@/ui/overlays";
import { List } from "@/ui/primitives";
import { ListItem } from "@/ui/primitives";
import { ListItemText } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { Typography } from "@/ui/primitives";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import type { BooklistDetail } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";
import { VisibilityChip } from "./CatalogDiscoveryCards";
import { BooklistFormDialog } from "./BooklistFormDialog";

type ErrorState = { kind: "raw"; message: string } | { kind: "fallback" } | null;

export function AddToBooklistDialog({ open, bookId, bookTitle, onClose, onCompleted }: {
  open: boolean;
  bookId: string;
  bookTitle: string;
  onClose: () => void;
  onCompleted: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<ErrorState>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const listsQuery = useQuery({
    queryKey: ["booklists", "mine", bookId, locale],
    queryFn: () => api.listBooklists(),
    enabled: open,
  });
  const personalLists = listsQuery.data?.items.filter((list) => list.kind === "PERSONAL" && list.ownedByViewer) ?? [];

  const error = errorState?.kind === "raw"
    ? errorState.message
    : errorState?.kind === "fallback"
      ? t("catalog.booklists.addDialog.addFailed")
      : "";

  const add = async (booklist: BooklistDetail) => {
    setBusyId(booklist.id);
    setErrorState(null);
    try {
      await api.addBooklistBooks(booklist.id, [bookId], booklist.revision);
      await queryClient.invalidateQueries({ queryKey: ["booklists"] });
      onCompleted(t("catalog.booklists.addDialog.addedNotice", { bookTitle, booklistTitle: booklist.title }));
      onClose();
    } catch (reason) {
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "fallback" });
    } finally {
      setBusyId(null);
    }
  };

  const created = async (booklist: BooklistDetail, _message: string) => {
    setCreateOpen(false);
    await add(booklist);
  };

  return (
    <>
      <Dialog open={open && !createOpen} onClose={busyId ? undefined : onClose} fullWidth maxWidth="sm">
        <DialogTitle>{t("catalog.booklists.addDialog.title", { title: bookTitle })}</DialogTitle>
        <DialogContent>
          <Stack sx={{ gap: `${tokens.spacing[4]}px` }}>
            {error ? <Alert severity="error">{error}</Alert> : null}
            {listsQuery.isPending ? (
              <Stack sx={{ alignItems: "center", py: `${tokens.spacing[8]}px` }}><CircularProgress /></Stack>
            ) : listsQuery.isError ? (
              <Alert severity="error">{t("catalog.booklists.addDialog.loadError")}</Alert>
            ) : personalLists.length ? (
              <List sx={{ p: 0, border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px`, overflow: "hidden" }}>
                {personalLists.map((booklist, index) => (
                  <ListItem key={booklist.id} divider={index < personalLists.length - 1} secondaryAction={
                    <Button size="small" disabled={Boolean(busyId)} onClick={() => void add(booklist)}>
                      {t("catalog.booklists.addDialog.addButton")}
                    </Button>
                  }>
                    <ListItemText primary={booklist.title} secondary={<Stack component="span" direction="row" sx={{ alignItems: "center", gap: `${tokens.spacing[2]}px`, mt: `${tokens.spacing[1]}px` }}><VisibilityChip visibility={booklist.visibility} /><Typography component="span" variant="caption" color="text.secondary">{t("catalog.booklists.bookCount", { count: booklist.bookCount })}</Typography></Stack>} />
                  </ListItem>
                ))}
              </List>
            ) : (
              <Box sx={{ textAlign: "center", py: `${tokens.spacing[8]}px` }}>
                <EmptyState compact title={t("catalog.booklists.addDialog.emptyPersonal")} />
              </Box>
            )}
            <Button variant={personalLists.length ? "outlined" : "contained"} onClick={() => setCreateOpen(true)}>{t("catalog.booklists.addDialog.createButton")}</Button>
          </Stack>
        </DialogContent>
        <DialogActions><Button onClick={onClose} disabled={Boolean(busyId)}>{t("common.cancel")}</Button></DialogActions>
      </Dialog>
      <BooklistFormDialog
        open={open && createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={(booklist, message) => void created(booklist, message)}
      />
    </>
  );
}
