import { BookCover } from "./BookCover";
// 书单成员管理抽屉协调加入、移除和排序，使用服务器返回的修订状态。
// Booklist membership drawer coordinates add/remove/reorder using server-returned revisions.
import { EmptyState } from "../ui/empty-state";
import { DeleteOutlineRounded } from "@/ui/icons";
import { DragIndicatorRounded } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { CircularProgress } from "@/ui/feedback";
import { Drawer } from "@/ui/overlays";
import { IconButton } from "@/ui/buttons";
import { List } from "@/ui/primitives";
import { ListItem } from "@/ui/primitives";
import { ListItemIcon } from "@/ui/primitives";
import { ListItemText } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { TextField } from "@/ui/forms";
import { Tooltip } from "@/ui/feedback";
import { Typography } from "@/ui/primitives";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useMemo, useState, type ChangeEvent, type DragEvent } from "react";
import { api } from "../api/client";
import type { BooklistDetail, BrowseBook } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

type ErrorState = { kind: "raw"; message: string } | { kind: "fallback" } | null;

async function loadAllBooklistBooks(id: string): Promise<BrowseBook[]> {
  const items: BrowseBook[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.listBooklistBooks({ id, cursor, limit: 100 });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export function BooklistOrganizerDrawer({ open, booklist, onClose, onChanged }: {
  open: boolean;
  booklist: BooklistDetail;
  onClose: () => void;
  onChanged: (booklist: BooklistDetail, message: string) => void;
}) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [ordered, setOrdered] = useState<BrowseBook[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<ErrorState>(null);
  const currentQuery = useQuery({
    queryKey: ["booklist-books", booklist.id, "organizer", locale],
    queryFn: () => loadAllBooklistBooks(booklist.id),
    enabled: open,
  });
  const sourceQuery = useQuery({
    queryKey: ["books", "booklist-source", deferredQuery, locale],
    queryFn: () => api.listBooks({ q: deferredQuery.trim() || undefined, sort: "title", limit: 100 }),
    enabled: open,
  });

  useEffect(() => {
    if (currentQuery.data) setOrdered(currentQuery.data);
  }, [currentQuery.data]);

  const currentIds = useMemo(() => new Set(ordered.map((book) => book.id)), [ordered]);
  const candidates = sourceQuery.data?.items.filter((book) => !currentIds.has(book.id)) ?? [];

  const error = errorState?.kind === "raw"
    ? errorState.message
    : errorState?.kind === "fallback"
      ? t("catalog.booklists.organizer.actionFailed")
      : "";

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["booklist", booklist.id] }),
      queryClient.invalidateQueries({ queryKey: ["booklist-books", booklist.id] }),
      queryClient.invalidateQueries({ queryKey: ["booklists"] }),
    ]);
  };

  const commitOrder = async (next: BrowseBook[]) => {
    const previous = ordered;
    setOrdered(next);
    setBusyId("order");
    setErrorState(null);
    try {
      const result = await api.reorderBooklistBooks(booklist.id, next.map((book) => book.id), booklist.revision);
      onChanged(result, t("catalog.booklists.organizer.orderSaved"));
      await refresh();
    } catch (reason) {
      setOrdered(previous);
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "fallback" });
    } finally {
      setBusyId(null);
    }
  };

  const drop = (bookId: string, target: number) => {
    if (busyId) return;
    const from = ordered.findIndex((book) => book.id === bookId);
    if (from < 0 || from === target) return;
    const next = [...ordered];
    const [moved] = next.splice(from, 1);
    next.splice(target, 0, moved);
    void commitOrder(next);
  };

  const add = async (bookId: string, title: string) => {
    setBusyId(bookId);
    setErrorState(null);
    try {
      const result = await api.addBooklistBooks(booklist.id, [bookId], booklist.revision);
      onChanged(result, t("catalog.booklists.organizer.addedNotice", { title }));
      await refresh();
    } catch (reason) {
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "fallback" });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (book: BrowseBook) => {
    setBusyId(book.id);
    setErrorState(null);
    try {
      const result = await api.removeBooklistBook(booklist.id, book.id, booklist.revision);
      onChanged(result, t("catalog.booklists.organizer.removedNotice", { title: book.title }));
      setOrdered((current) => current.filter((candidate) => candidate.id !== book.id));
      await refresh();
    } catch (reason) {
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "fallback" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Drawer anchor="right" title={t("catalog.booklists.organizer.title", { title: booklist.title })} closeLabel={t("catalog.booklists.organizer.closeLabel")} open={open} onClose={busyId ? undefined : onClose} slotProps={{ paper: { sx: { width: { xs: "100%", md: 960 }, maxWidth: "100vw" } } }}>
      <Stack sx={{ minHeight: "100%", p: { xs: `${tokens.spacing[4]}px`, sm: `${tokens.spacing[6]}px` }, gap: `${tokens.spacing[5]}px` }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        {booklist.visibility === "PUBLIC" ? <Alert severity="info">{t("catalog.booklists.organizer.publicNotice")}</Alert> : null}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0, .9fr) minmax(0, 1.1fr)" }, gap: `${tokens.spacing[8]}px`, alignItems: "start" }}>
          <Box component="section" aria-labelledby="current-booklist-heading">
            <Stack direction="row" sx={{ alignItems: "center", minHeight: tokens.layout.touchTarget, mb: `${tokens.spacing[3]}px` }}><Typography id="current-booklist-heading" variant="h5">{t("catalog.booklists.organizer.currentOrder")}</Typography></Stack>
            {currentQuery.isPending ? <Stack sx={{ alignItems: "center", py: `${tokens.spacing[10]}px` }}><CircularProgress /></Stack> : ordered.length ? (
              <List role="list" sx={{ p: 0, border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px`, overflow: "hidden" }}>
                {ordered.map((book, index) => (
                  <ListItem
                    key={book.id}
                    role="listitem"
                    divider={index < ordered.length - 1}
                    draggable={!busyId}
                    onDragStart={(event: DragEvent<HTMLDivElement>) => event.dataTransfer.setData("text/booklist-book", book.id)}
                    onDragOver={(event: DragEvent<HTMLDivElement>) => event.preventDefault()}
                    onDrop={(event: DragEvent<HTMLDivElement>) => { event.preventDefault(); drop(event.dataTransfer.getData("text/booklist-book"), index); }}
                    sx={{ gap: `${tokens.spacing[2]}px`, px: `${tokens.spacing[3]}px`, "& > .bk-list-item-content": { display: { xs: "grid", sm: "flex" }, gridTemplateColumns: "auto auto minmax(0, 1fr)", gap: `${tokens.spacing[2]}px` } }}
                  >
                    <ListItemIcon sx={{ minWidth: tokens.spacing[8], color: "text.disabled", cursor: "grab" }}><DragIndicatorRounded aria-hidden /></ListItemIcon>
                    <BookCover src={book.coverUrl} alt="" sx={{ width: `${tokens.spacing[10]}px` }} />
                    <ListItemText primary={book.title} secondary={book.author} sx={{ minWidth: 0 }} />
                    <Stack direction="row" spacing={0} sx={{ gridColumn: { xs: "1 / -1", sm: "auto" }, justifySelf: "end", flexShrink: 0 }}>
                      <Tooltip title={t("catalog.booklists.organizer.removeTooltip")}><span><IconButton size="small" color="error" disabled={Boolean(busyId)} onClick={() => void remove(book)} aria-label={t("catalog.booklists.organizer.removeAriaLabel", { title: book.title })}><DeleteOutlineRounded fontSize="small" /></IconButton></span></Tooltip>
                    </Stack>
                  </ListItem>
                ))}
              </List>
            ) : <EmptyState compact title={t("catalog.booklists.organizer.emptyCurrent")} />}
          </Box>
          <Stack component="aside" sx={{ gap: `${tokens.spacing[3]}px`, position: { md: "sticky" }, top: `${tokens.spacing[6]}px` }}>
            <Stack sx={{ gap: `${tokens.spacing[3]}px` }}>
              <Stack direction="row" sx={{ alignItems: "center", minHeight: tokens.layout.touchTarget }}>
                <Typography variant="h5">{t("catalog.booklists.organizer.addBooksHeading")}</Typography>
              </Stack>
              <TextField fullWidth aria-label={t("catalog.booklists.organizer.searchPlaceholder")} placeholder={t("catalog.booklists.organizer.searchPlaceholder")} value={query} onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)} />
            </Stack>
            {sourceQuery.isPending ? <Stack sx={{ alignItems: "center", py: `${tokens.spacing[8]}px` }}><CircularProgress size={24} /></Stack> : candidates.length ? (
              <List sx={{ p: 0, maxHeight: { md: "62vh" }, overflowY: "auto", border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px` }}>
                {candidates.map((book, index) => (
                  <ListItem key={book.id} divider={index < candidates.length - 1} secondaryAction={<Button size="small" disabled={Boolean(busyId)} onClick={() => void add(book.id, book.title)}>{t("catalog.booklists.organizer.addButton")}</Button>}>
                    <ListItemText primary={book.title} secondary={book.author} />
                  </ListItem>
                ))}
              </List>
            ) : <EmptyState compact title={t("catalog.booklists.organizer.emptyCandidates")} />}
          </Stack>
        </Box>
      </Stack>
    </Drawer>
  );
}
