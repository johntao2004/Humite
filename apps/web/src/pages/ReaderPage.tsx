import { HttpErrorPage, pageFailure } from "./HttpErrorPage";
import { groupAnnotations, sameAnnotationSelection } from "../domain/annotation-groups";
import { bindAnnotationNoteActivation } from "../components/readers/annotation-activation";
import { readMingLibraryReaderState } from './ming-library-view';
import { usePermissions } from "../auth/permissions";
import { AiAssistantButton } from "../features/ai/AiAssistant";
import { EmptyState } from "../ui/empty-state";
import type { IndependentReaderSource } from "../components/readers/independent-reader-source";
import { registerSessionSaver } from "../auth/session-save";
import { BookmarkRounded } from "@/ui/icons";
import { IconButton } from "@/ui/buttons";
import { bookmarkIsVisible, bookmarkLabel, bookmarkTocIndex } from "../components/readers/reader-bookmarks";
import { AutoStoriesRounded } from "@/ui/icons";
import { CheckRounded } from "@/ui/icons";
import { CloseRounded } from "@/ui/icons";
import { SystemThemeOutlined } from "@/ui/icons";
import { FontDownloadRounded } from "@/ui/icons";
import { FormatBoldRounded } from "@/ui/icons";
import { FormatSizeRounded } from "@/ui/icons";
import { FormatUnderlinedRounded } from "@/ui/icons";
import { NavigateBeforeRounded } from "@/ui/icons";
import { NavigateNextRounded } from "@/ui/icons";
import { NoteAddOutlined } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { ButtonBase } from "@/ui/buttons";
import { Card } from "@/ui/cards";
import { Chip } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { Dialog } from "@/ui/overlays";
import { DialogActions } from "@/ui/overlays";
import { DialogContent } from "@/ui/overlays";
import { DialogTitle } from "@/ui/overlays";
import { Divider } from "@/ui/feedback";
import { Drawer } from "@/ui/overlays";
import { List } from "@/ui/primitives";
import { ListItemButton } from "@/ui/primitives";
import { ListItemText } from "@/ui/primitives";
import { Menu } from "@/ui/primitives";
import { MenuItem } from "@/ui/primitives";
import { Popover } from "@/ui/primitives";
import { Slider } from "@/ui/forms";
import { Snackbar } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { InputActionGroup, Switch } from "@/ui/forms";
import { MarkdownEditor } from "../features/content/MarkdownEditor";
import { AnnotationNoteMarkdown } from "../components/AnnotationNoteMarkdown";
import { Tooltip } from "@/ui/feedback";
import { Typography } from "@/ui/primitives";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type MouseEvent, type TouchEvent } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { READER_SHELL_HEIGHT, readerShellHeight } from "../components/readers/reader-layout";
import { PageTurnShade } from "../components/readers/PageTurnShade";
import { ReaderTopBar } from "../components/readers/ReaderTopBar";
import { classifyReaderTapZone, hasReaderTextSelection, isEditableReaderTarget, isReaderHorizontalSwipe, isReaderInteractiveTapTarget } from "../components/readers/reader-navigation";
import { readerSelectionFromRect, type ReaderSelection, type TocItem } from "../components/readers/types";
import { useReaderPageLayout } from "../components/readers/use-reader-page-layout";
import { useReaderVisibleHeight } from "../components/readers/use-reader-visible-height";
import { usePageTurnTransition } from "../components/readers/use-page-turn-transition";
import { readerWidthSx } from "../components/PageHeader";
import { getDemoChapter } from "../data/demo";
import { annotationColorHex, getHighlightColorPresets, highlightColorPresets, readerHighlightStyle, type AnnotationTextTheme } from "../domain/annotation-colors";
import type { Annotation, AnnotationStyle, Book, DisplayBook, HighlightColor } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import { translate } from "../i18n/messages";
import { tokens } from "../theme/tokens";
import { useHumiteTheme } from "../theme/HumiteThemeProvider";
import { getThemeLabel, humiteThemeOptions } from "../theme/theme";
import { DEFAULT_READER_SETTINGS, PRESET_READER_FONTS, readReaderSettings, readerFontFamily, type ReaderSettings, type ReaderTheme } from "../components/readers/reader-fonts";
import { useIsMobileViewport } from "../hooks/useIsMobileViewport";
import { removeLocalPreference, saveLocalPreference } from "../utils/local-preferences";
import { readReaderNoteDraft } from "../components/readers/reader-note-draft";

const EpubDocumentReader = lazy(() => import("../components/readers/EpubDocumentReader"));
const PdfDocumentReader = lazy(() => import("../components/readers/PdfDocumentReader"));

function isPrivateBook(book: Book | DisplayBook): book is Book {
  return "progress" in book;
}

export function ReaderPage() {
  const { bookId } = useParams();
  return <ReaderWorkspace key={bookId} />;
}

// 文章与书籍共享完整阅读界面，独立来源只注入内容和持久化。
/** Books and independent content share one reader UI and inject their own persistence. */
export function ReaderWorkspace({ source }: { source?: IndependentReaderSource }) {
  const { t, locale } = useI18n();
  const { bookId: routeBookId = "" } = useParams();
  const bookId = source?.id ?? routeBookId;
  const { user } = useAuth();
  const { can } = usePermissions();
  const canAnnotate = can(source?.annotationPermission ?? "reader.annotate");
  const { mode: readerTheme, isAuto: followsSystemTheme, setMode: setHumiteTheme, followSystem } = useHumiteTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const readerLocation = useLocation();
  const libraryReturnState = user ? readMingLibraryReaderState(readerLocation.state) : null;
  const returnToLibrary = () => source ? source.onBack() : libraryReturnState
    ? navigate('/virtual-library', {state: libraryReturnState})
    : navigate(user ? "/library/all" : "/library");
  const annotationTarget = source ? source.initialLocator : searchParams.get("locator") ?? undefined;
  const queryClient = useQueryClient();
  // 访客走公开书籍接口且不读取私有批注；认证缓存隔离由 AuthProvider 管理。
  // Guests use public book APIs without private annotations; AuthProvider owns identity-related cache isolation.
  const guest = !user;
  const bookQuery = useQuery<Book | DisplayBook>({
    queryKey: ["reader-book", bookId, guest, locale],
    queryFn: async () => guest ? api.getDisplayBook(bookId) : api.getBook(bookId),
    enabled: Boolean(bookId) && !source,
    placeholderData: (previousData, previousQuery) => (
      previousQuery?.queryKey[1] === bookId && previousQuery?.queryKey[2] === guest
        ? previousData
        : undefined
    ),
  });
  const annotationQueryKey = ["annotations", bookId] as const;
  const annotationsQuery = useQuery({ queryKey: annotationQueryKey, queryFn: () => api.listAnnotations(bookId), enabled: Boolean(user) && !source });
  const readerSettingsKey = `humite-reader-settings:${user?.id ?? "anonymous"}`;
  const readerFontsQuery = useQuery({ queryKey: ["reader-fonts"], queryFn: api.listReaderFonts, staleTime: 5 * 60_000, enabled: Boolean(user) });
  const availableFonts = readerFontsQuery.data ?? PRESET_READER_FONTS;
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(() => readReaderSettings(readerSettingsKey));
  const [settingsAnchor, setSettingsAnchor] = useState<HTMLElement | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const focusedNoteRef = useRef<HTMLDivElement | null>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocItems, setTocItems] = useState<TocItem[]>([]);
  const [targetRevision, setTargetRevision] = useState(0);
  const jumpTo = (locator?: string) => { if (!locator) return; setReaderTarget(locator); setTargetRevision(value => value + 1); };
  const [readerTarget, setReaderTarget] = useState<string | undefined>(annotationTarget);
  const [selection, setSelection] = useState<ReaderSelection | null>(() => {
    const previewParams = new URLSearchParams(window.location.search);
    if (!import.meta.env.DEV || previewParams.get("preview") !== "annotation-toolbar") return null;
    const previewX = Number(previewParams.get("previewX"));
    const previewY = Number(previewParams.get("previewY"));
    return {
      quote: translate(getActiveLocale(), "reader.demo.devPreviewQuote"),
      locator: "epubcfi(/6/14!/4/2)",
      x: Number.isFinite(previewX) && previewX > 0 ? previewX : window.innerWidth / 2,
      y: Number.isFinite(previewY) && previewY > 0 ? previewY : window.innerWidth < tokens.layout.breakpointMobile ? 289 : 315,
      placement: "ABOVE",
    };
  });
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [note, setNote] = useState("");
  const [highlightColor, setHighlightColor] = useState<HighlightColor>("YELLOW");
  const [annotationBusy, setAnnotationBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [currentLocator, setCurrentLocator] = useState(source ? source.initialLocator ?? "" : api.isDemo ? "epubcfi(/6/14!/4/2)" : "");
  const [visibleEndLocator, setVisibleEndLocator] = useState<string | undefined>();
  const [readerProgress, setReaderProgress] = useState<number | null>(null);
  const visibleHeight = useReaderVisibleHeight();
  const isMobile = useIsMobileViewport();
  const [chromeVisible, setChromeVisible] = useState(true);
  const toggleChrome = useCallback(() => setChromeVisible((visible) => !visible), []);
  const currentFont = availableFonts.find((font) => font.id === readerSettings.fontId && font.status === "ENABLED") ?? PRESET_READER_FONTS[0];
  const currentTheme = humiteThemeOptions[readerTheme].reader;
  const fontSize = readerSettings.fontSize;
  const fontFamily = readerFontFamily(currentFont);
  const bookAnnotations = useMemo(() => user ? (source?.annotations ?? annotationsQuery.data ?? []).filter((item) => item.bookId === bookId) : [], [source?.annotations, annotationsQuery.data, bookId, user]);
  const annotationGroups = useMemo(() => groupAnnotations(bookAnnotations.filter(item => item.type !== "BOOKMARK")), [bookAnnotations]);
  const annotationGroupsRef = useRef(annotationGroups);
  useEffect(() => { annotationGroupsRef.current = annotationGroups; }, [annotationGroups]);
  const annotations = useMemo(() => annotationGroups.map(group => ({ ...group.annotation, note: group.notes.join("\n\n") })), [annotationGroups]);
  const bookmarks = useMemo(() => bookAnnotations.filter((item): item is Annotation & { locator: string } => item.type === "BOOKMARK" && Boolean(item.locator)), [bookAnnotations]);
  const bookmark = bookmarks.find(item => bookmarkIsVisible(item.locator, currentLocator, visibleEndLocator));
  const bookmarkSections = bookmarks.map(item => bookmarkTocIndex(item.locator, tocItems));
  useReadingTimeTracking(bookId, !source && bookQuery.isSuccess && Boolean(user));
  const readerDocument = source ?? bookQuery.data;
  const demo = !source && api.isDemo;
  const notesTitle = source ? t("reader.notes.articleTitle") : t("reader.notes.bookTitle");
  const selectedAnnotationGroup = useMemo(() => selection ? annotationGroups.find(group => sameAnnotationSelection(group.annotation, { ...selection, bookId })) : undefined, [annotationGroups, bookId, selection]);
  const noteDraftKey = user && bookId ? `humite-${source ? "article-note-draft" : "note-draft"}:${user.id}:${bookId}` : undefined;

  useEffect(() => {
    if (!readerFontsQuery.isSuccess) return;
    const validFont = availableFonts.some((font) => font.id === readerSettings.fontId && font.status === "ENABLED");
    if (!validFont) setReaderSettings((current) => ({ ...current, fontId: DEFAULT_READER_SETTINGS.fontId }));
  }, [availableFonts, readerFontsQuery.isSuccess, readerSettings.fontId]);

  useEffect(() => {
    saveLocalPreference(readerSettingsKey, JSON.stringify({ ...readerSettings, theme: readerTheme }));
  }, [readerSettings, readerSettingsKey, readerTheme]);

  useEffect(() => {
    if (!noteDraftKey) return;
    const draft = readReaderNoteDraft(noteDraftKey);
    if (!draft) return;
    setNote(draft.note);
    setSelection(draft.selection);
    setNoteComposerOpen(Boolean(draft.note));
  }, [noteDraftKey]);
  useEffect(() => {
    if(noteDraftKey && selection) saveLocalPreference(noteDraftKey,JSON.stringify({note,selection}));
  },[noteDraftKey,noteComposerOpen,note,selection]);
  const handleReaderSelection = useCallback((nextSelection: ReaderSelection) => {
    if (!user) return;
    const normalized = { ...nextSelection, locator: source?.resolveAnnotationLocator?.(nextSelection.locator, nextSelection.quote) ?? nextSelection.locator };
    const existing = annotationGroupsRef.current.find(group => sameAnnotationSelection(group.annotation, { ...normalized, bookId }));
    setSelection(normalized);
    setNoteComposerOpen(false);
    setNote(existing?.notes.join("\n\n") ?? "");
    if (existing) setHighlightColor(highlightColorPresets.find(preset => preset.hex === annotationColorHex(existing.annotation.color))?.value ?? "YELLOW");
  }, [bookId, source?.resolveAnnotationLocator, user]);
  const handleNavigation = useCallback((items: TocItem[]) => setTocItems(items), []);
  const independentPosition = source?.onPosition;
  const handlePosition = useCallback((locator: string, progress: number, endLocator?: string) => {
    setCurrentLocator(locator);
    setVisibleEndLocator(endLocator);
    setReaderProgress(progress);
    independentPosition?.(locator, progress);
  }, [independentPosition]);
  useEffect(() => setReaderTarget(annotationTarget), [annotationTarget]);

  const captureSelection = () => {
    const nativeSelection = window.getSelection();
    const quote = nativeSelection?.toString().trim() ?? "";
    if (!quote || quote.length > 600) return;
    const range = nativeSelection?.rangeCount ? nativeSelection.getRangeAt(0) : null;
    const rect = range?.getBoundingClientRect();
    if (rect) {
      handleReaderSelection(readerSelectionFromRect({ quote, locator: currentLocator, rect }));
    }
  };

  const closeSelection = useCallback(() => {
    if(noteDraftKey) removeLocalPreference(noteDraftKey);
    setSelection(null);
    setNoteComposerOpen(false);
    setNote("");
    window.getSelection()?.removeAllRanges();
    document.querySelectorAll("iframe").forEach((frame) => {
      try {
        frame.contentWindow?.getSelection()?.removeAllRanges();
      } catch {
        // Ignore cross-origin iframes.
      }
    });
  }, [noteDraftKey]);

  const dismissAnnotationTools = useCallback(() => {
    if (selection && !noteComposerOpen) closeSelection();
  }, [selection, noteComposerOpen, closeSelection]);

  const openAnnotationNotes = useCallback((id: string, rect?: DOMRect) => {
    const group = annotationGroupsRef.current.find(item => item.ids.includes(id));
    if (!group || !user) return;
    if (source && group.notes.length) {
      closeSelection();
      setNotesOpen(!(notesOpen && focusedNoteId === group.annotation.id));
      setFocusedNoteId(group.annotation.id);
      return;
    }
    if (selection && group.ids.includes(selectedAnnotationGroup?.annotation.id ?? "")) {
      closeSelection();
      return;
    }
    const annotation = group.annotation;
    handleReaderSelection(readerSelectionFromRect({ quote: annotation.quote ?? "", locator: annotation.locator ?? currentLocator, rect: rect ?? new DOMRect(0, 0, 1, 1) }));
  }, [handleReaderSelection, user, currentLocator, source, closeSelection, notesOpen, focusedNoteId, selection, selectedAnnotationGroup]);
  const focusCurrentNote = useCallback(() => {
    focusedNoteRef.current?.scrollIntoView?.({ block: "nearest" });
    focusedNoteRef.current?.focus({ preventScroll: true });
  }, []);

  const invalidateAnnotationQueries = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["annotations"],
      predicate: (query) => Boolean(source) || !(query.queryKey.length === 2 && query.queryKey[1] === bookId),
    });
    void queryClient.invalidateQueries({ queryKey: ["annotation-books"] });
    void queryClient.invalidateQueries({ queryKey: ["notes-feed-books"] });
    if (source) void queryClient.invalidateQueries({ queryKey: ["article-notes"] });
  }, [bookId, queryClient, source]);

  const saveAnnotation = async (style: AnnotationStyle, withNote = false, color = highlightColor) => {
    if (!canAnnotate || !user || !selection || !readerDocument || annotationBusy) return;
    setAnnotationBusy(true);
    setNotice("");
    try {
      const draft = {
        bookId,
        bookTitle: readerDocument.title,
        type: withNote ? "NOTE" as const : "HIGHLIGHT" as const,
        quote: selection.quote,
        note: withNote ? note.trim() : "",
        locator: selection.locator,
        style,
        color,
      };
      const saved = source ? await source.createAnnotation(draft) : await api.createAnnotation(draft);
      if (!source) queryClient.setQueryData<Annotation[]>(annotationQueryKey, current => [saved, ...(current ?? []).filter(item => item.id !== saved.id && !sameAnnotationSelection(item, saved))]);
      invalidateAnnotationQueries();
      closeSelection();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t("reader.annotations.syncError"));
    } finally {
      setAnnotationBusy(false);
    }
  };

  const removeAnnotation = async (id: string) => {
    if (!user) return;
    if (source) {
      await source.deleteAnnotation(id);
      invalidateAnnotationQueries();
    } else {
      await api.deleteAnnotation(id);
      queryClient.setQueryData(annotationQueryKey, (current: unknown) => Array.isArray(current)
        ? current.filter((item) => typeof item !== "object" || item === null || !("id" in item) || item.id !== id)
        : []);
      invalidateAnnotationQueries();
    }
  };
  const removeFromNotes = async (ids: readonly string[]) => {
    try { for (const id of ids) await removeAnnotation(id); setNotice(t("reader.annotations.deletedNotice")); }
    catch (error) { setNotice(error instanceof Error ? error.message : t("reader.annotations.deleteError")); }
  };

  const toggleBookmark = async () => {
    if (!canAnnotate || !user || !readerDocument || bookmarkBusy || (!bookmark && !currentLocator)) return;
    setBookmarkBusy(true);
    try {
      if (bookmark) {
        await removeAnnotation(bookmark.id);
        setNotice(t("reader.bookmarks.removedNotice"));
      } else {
        const draft = {
          bookId,
          bookTitle: readerDocument.title,
          type: "BOOKMARK" as const,
          quote: "",
          note: "",
          locator: currentLocator,
          style: "HIGHLIGHT" as const,
          color: "GOLD" as const,
        };
        const saved = source ? await source.createAnnotation(draft) : await api.createAnnotation(draft);
        if (!source) queryClient.setQueryData(annotationQueryKey, (current: unknown) => [saved, ...(Array.isArray(current) ? current : [])]);
        invalidateAnnotationQueries();
        setNotice(t("reader.bookmarks.addedNotice"));
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t("reader.bookmarks.syncError"));
    } finally {
      setBookmarkBusy(false);
    }
  };

  if (!source && bookQuery.isPending) return <Stack spacing={2} sx={{ minHeight: READER_SHELL_HEIGHT, alignItems: "center", justifyContent: "center" }}><CircularProgress /><Typography color="text.secondary">{t("reader.loading.openingBook")}</Typography></Stack>;
  if (!source && (bookQuery.isError || !bookQuery.data)) return <HttpErrorPage failure={pageFailure(bookQuery.error, locale)} title={t("reader.loading.openBookError")} actions={<><Button onClick={() => void bookQuery.refetch()}>{t("common.retry")}</Button><Button onClick={returnToLibrary}>{t("reader.back.library")}</Button></>} />;
  const book = readerDocument;
  if (!book) return null;
  if (!book.format) return <Stack spacing={2} sx={{ minHeight: READER_SHELL_HEIGHT, alignItems: "center", justifyContent: "center" }}><Alert severity="info">{t("reader.loading.noAvailableFile")}</Alert><Button onClick={returnToLibrary}>{t("reader.back.bookshelf")}</Button></Stack>;
  const privateBook = !source && bookQuery.data && isPrivateBook(bookQuery.data) ? bookQuery.data : undefined;
  const savedProgress = source?.progress ?? (privateBook ? privateBook.progress / 100 : 0);
  const progressPercent = source ? Math.round((readerProgress ?? savedProgress) * 100) : privateBook ? (demo ? savedProgress * 100 : Math.round((readerProgress ?? savedProgress) * 100)) : 0;
  const readerStatus = privateBook && demo ? t("reader.demo.chapterLabel") : guest ? t("reader.status.readOnly") : t("reader.status.progress", { percent: progressPercent });
  const readerSubtitle = [book.author, source?.label, readerStatus].filter(Boolean).join(" · ");
  const showAnnotationToolbar = Boolean(canAnnotate && user && selection) && !noteComposerOpen;
  const annotationToolbarBorder = `1px solid ${readerTheme === "NIGHT" ? "rgba(255,255,255,.14)" : "rgba(42,39,34,.12)"}`;
  const annotationToolbarContent = (
    <>
      <Stack direction="row" sx={isMobile ? { justifyContent: "space-around" } : undefined}>
        <AnnotationToolButton label={t("reader.annotations.highlightAndNote")} icon={<NoteAddOutlined fontSize="small" />} disabled={annotationBusy} onClick={() => setNoteComposerOpen(true)} />
        <AnnotationToolButton label={t("reader.annotations.underline")} icon={<FormatUnderlinedRounded fontSize="small" />} disabled={annotationBusy} onClick={() => void saveAnnotation("UNDERLINE")} />
        <AnnotationToolButton label={t("reader.annotations.bold")} icon={<FormatBoldRounded fontSize="small" />} disabled={annotationBusy} onClick={() => void saveAnnotation("BOLD")} />
      </Stack>
      <Divider sx={{ my: 0 }} />
      <AnnotationColorSwatches
        value={highlightColor}
        onChange={(color) => {
          setHighlightColor(color);
          void saveAnnotation("HIGHLIGHT", false, color);
        }}
        disabled={annotationBusy}
        applyImmediately
      />
    </>
  );

  return (
    <Box data-reader-visible-height={visibleHeight || undefined} sx={{ height: readerShellHeight(visibleHeight, !isMobile), minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", bgcolor: "background.default", color: "text.primary", transition: "background-color 180ms ease" }}>
      <ReaderTopBar
        title={book.title}
        subtitle={readerSubtitle}
        format={source ? "ARTICLE" : book.format}
        notesLabel={notesTitle}
        notesAvailable={Boolean(source) || !guest}
        progressPercent={progressPercent}
        tableOfContentsAvailable={tocItems.length > 0 || bookmarks.length > 0}
        tableOfContentsLabel={tocItems.length > 0 ? t("reader.toc.title") : t("reader.bookmarks.title")}
        bookmarked={Boolean(bookmark)}
        bookmarkBusy={bookmarkBusy || !currentLocator || (!source && annotationsQuery.isPending)}
        privateActions={!guest && canAnnotate}
        collapsed={isMobile && !chromeVisible}
        onBack={returnToLibrary}
        backLabel={source?.backLabel ?? (libraryReturnState ? t("reader.back.virtualLibrary") : user ? t("reader.back.allBooks") : t("reader.back.library"))}
        onOpenTableOfContents={() => setTocOpen(true)}
        onToggleBookmark={() => void toggleBookmark()}
        onOpenSettings={(event: MouseEvent<HTMLButtonElement>) => setSettingsAnchor(event.currentTarget)}
        onOpenNotes={() => { setFocusedNoteId(null); setNotesOpen(true); }}
      />

      {source?.error && <Alert severity="error">{source.error}</Alert>}
      <Box sx={{ position: "relative", flex: "1 1 auto", minHeight: 0, overflow: "hidden" }}>
        {!demo ? (
          <Suspense fallback={<Stack sx={{ height: "100%", alignItems: "center", justifyContent: "center" }}><CircularProgress /></Stack>}>
            {book.format === "PDF"
              ? <PdfDocumentReader bookId={bookId} annotations={annotations} onAnnotationActivate={openAnnotationNotes} onToggleChrome={isMobile ? toggleChrome : undefined} theme={currentTheme} fontSize={fontSize} fontFamily={fontFamily} pageTurnEnabled={readerSettings.pageTurnEnabled} fontSourceUrl={!guest && currentFont.source === "CUSTOM" ? `/api/v1/reader-fonts/${currentFont.id}/content` : undefined} contentUrl={source?.contentUrl ?? (guest ? `/api/v1/display-books/${bookId}/content` : undefined)} readOnly={Boolean(source) || guest} target={readerTarget} targetRevision={targetRevision} onNavigation={handleNavigation} onSelect={handleReaderSelection} onPosition={handlePosition} />
              : <EpubDocumentReader onAnnotationDismiss={dismissAnnotationTools} onToggleChrome={isMobile ? toggleChrome : undefined} flow={source?.flow} contentLabel={source?.label} bookId={bookId} annotations={annotations} onAnnotationActivate={openAnnotationNotes} theme={currentTheme} fontSize={fontSize} fontFamily={fontFamily} pageTurnEnabled={readerSettings.pageTurnEnabled} fontSourceUrl={!guest && currentFont.source === "CUSTOM" ? `/api/v1/reader-fonts/${currentFont.id}/content` : undefined} contentUrl={source?.contentUrl ?? (guest ? `/api/v1/display-books/${bookId}/content` : undefined)} readOnly={Boolean(source) || guest} target={readerTarget} targetRevision={targetRevision} onNavigation={handleNavigation} onSelect={handleReaderSelection} onPosition={handlePosition} />}
          </Suspense>
        ) : <DemoPagedSurface bookTitle={book.title} format={book.format} theme={currentTheme} night={readerTheme === "NIGHT"} fontFamily={fontFamily} fontSize={fontSize} pageTurnEnabled={readerSettings.pageTurnEnabled} paragraphs={getDemoChapter(locale)} annotations={annotations} hasSelection={Boolean(selection)} onToggleChrome={isMobile ? toggleChrome : undefined} onAnnotationActivate={openAnnotationNotes} onMouseUp={captureSelection} />}
      </Box>

      {!isMobile ? (
        <Popover
          open={showAnnotationToolbar}
          onClose={closeSelection}
          anchorReference="anchorPosition"
          anchorPosition={selection ? { left: Math.round(selection.x), top: Math.max(12, Math.round(selection.y)) } : undefined}
          transformOrigin={{ vertical: selection?.placement === "BELOW" ? "top" : "bottom", horizontal: "center" }}
          marginThreshold={8}
          slotProps={{ paper: { sx: { bgcolor: currentTheme.background, color: currentTheme.foreground, border: annotationToolbarBorder } } }}
        >
          <Stack role="toolbar" aria-label={t("reader.annotations.toolbarAriaLabel")} sx={{ p: 0.5 }}>
            {annotationToolbarContent}
          </Stack>
        </Popover>
      ) : (
        showAnnotationToolbar && (
          <Box
            role="toolbar"
            aria-label={t("reader.annotations.toolbarAriaLabel")}
            sx={{
              position: "fixed",
              left: `${tokens.spacing[3]}px`,
              right: `${tokens.spacing[3]}px`,
              bottom: "calc(16px + env(safe-area-inset-bottom, 0px))",
              zIndex: 1450,
              p: 1,
              borderRadius: `${tokens.radius.lg}px`,
              bgcolor: currentTheme.background,
              color: currentTheme.foreground,
              boxShadow: tokens.shadow.popover,
              border: annotationToolbarBorder,
              display: "flex",
              flexDirection: "column",
              gap: 0.5,
            }}
          >
            <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1, pl: 0.5 }}>
              <Typography variant="caption" noWrap sx={{ flex: 1, minWidth: 0, color: currentTheme.muted }}>
                “{selection?.quote}”
              </Typography>
              <IconButton aria-label={t("reader.annotations.closeToolbarAriaLabel")} onClick={closeSelection} size="small">
                <CloseRounded fontSize="small" />
              </IconButton>
            </Stack>
            {annotationToolbarContent}
          </Box>
        )
      )}

      <Dialog
        open={Boolean(canAnnotate && user && selection) && noteComposerOpen}
        onClose={() => { setNoteComposerOpen(false); setNote(""); }}
        fullWidth
        maxWidth="xs"
        slotProps={{ paper: { sx: { bgcolor: currentTheme.background, color: currentTheme.foreground } } }}
      >
        <DialogTitle sx={{ pb: 1 }}>{selectedAnnotationGroup?.notes.length ? t("reader.notes.dialogEditTitle") : t("reader.notes.dialogCreateTitle")}</DialogTitle>
        <DialogContent>
          <Typography component="div" variant="body2" sx={{ mb: 2, color: currentTheme.foreground, fontFamily: tokens.typography.fontFamily.display, maxHeight: 86, overflow: "auto" }}><Box component="span" sx={{ ...readerHighlightStyle(highlightColor, currentTheme), borderRadius: "var(--radius-md)", boxDecorationBreak: "clone" }}>“{selection?.quote}”</Box></Typography>
          <Typography variant="caption" color="text.secondary">{t("reader.notes.colorHeading")}</Typography>
          <AnnotationColorSwatches value={highlightColor} onChange={setHighlightColor} disabled={annotationBusy} compact />
          <InputActionGroup>
            <MarkdownEditor label={t("reader.notes.editorLabel")} mode="note" value={note} onChange={setNote} disabled={annotationBusy} maxLength={20_000} autoFocus />
            {!source && noteComposerOpen && can("notes.edit") && <AiAssistantButton source="NOTE_DRAFT" label={t("reader.notes.aiOrganizeNote")} iconOnly draft={note} disabled={annotationBusy} onApply={setNote} />}
          </InputActionGroup>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, justifyContent: "space-between" }}><Button color="inherit" disabled={annotationBusy} onClick={closeSelection}>{t("common.cancel")}</Button><Button variant="contained" disabled={!note.trim() || annotationBusy} onClick={() => void saveAnnotation(selectedAnnotationGroup?.annotation.style ?? "HIGHLIGHT", true)}>{t("reader.notes.saveButton")}</Button></DialogActions>
      </Dialog>

      <Menu anchorEl={settingsAnchor} open={Boolean(settingsAnchor)} onClose={() => setSettingsAnchor(null)} slotProps={{ paper: { sx: { width: { xs: `calc(100vw - ${tokens.spacing[6]}px)`, sm: 360 }, maxWidth: `calc(100vw - ${tokens.spacing[6]}px)`, maxHeight: `calc(100dvh - ${tokens.spacing[8]}px)`, overflowY: "auto", overscrollBehavior: "contain", p: 1 } } }}>
        <Box sx={{ px: 2, py: 1.5 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}><FontDownloadRounded /><Typography sx={{ fontWeight: 700 }}>{t("reader.settings.title")}</Typography></Stack>
          <Typography variant="caption" color="text.secondary">{t("reader.settings.fontSection")}</Typography>
          <Stack spacing={0.5} sx={{ mt: 0.75 }}>
            {availableFonts.map((font) => {
              const displayName = font.source === "PRESET" && font.id === "source-han-sans-sc" ? t("settings.fonts.presetSourceHanSans") : font.displayName;
              return <MenuItem key={font.id} selected={readerSettings.fontId === font.id} onClick={() => setReaderSettings((current) => ({ ...current, fontId: font.id }))} sx={{ borderRadius: 1.5, display: "block", py: 1 }}>
                <Stack direction="row" sx={{ alignItems: "center", gap: 1 }}><Typography sx={{ fontFamily: readerFontFamily(font), fontSize: tokens.typography.fontSize.titleSm }}>{displayName}</Typography><Chip size="small" variant="outlined" label={font.kind === "SERIF" ? t("reader.settings.fontKindSerif") : t("reader.settings.fontKindSans")} sx={{ ml: "auto" }} />{readerSettings.fontId === font.id && <CheckRounded fontSize="small" color="primary" />}</Stack>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25, fontFamily: readerFontFamily(font) }}>{t("reader.settings.fontPreview")}</Typography>
              </MenuItem>;
            })}
          </Stack>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 1.5, mb: 1 }}><FormatSizeRounded /><Typography sx={{ fontWeight: 700 }}>{t("reader.settings.fontSize")}</Typography><Typography variant="body2" color="text.secondary" sx={{ ml: "auto" }}>{fontSize}px</Typography></Stack>
          <Slider min={16} max={28} step={1} value={fontSize} onChange={(_event: unknown, value: number | number[]) => setReaderSettings((current) => ({ ...current, fontSize: Array.isArray(value) ? value[0] : value }))} valueLabelDisplay="auto" />
          {source?.flow !== "scrolled-doc" && <Stack direction="row" sx={{ alignItems: "center", gap: 1.25, mt: 1.5 }}>
            <AutoStoriesRounded />
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 700 }}>{t("reader.settings.pageTurnTitle")}</Typography>
              <Typography variant="caption" color="text.secondary">
                {readerSettings.pageTurnEnabled ? t("reader.settings.pageTurnMobileHint") : t("reader.settings.pageTurnDirectHint")}
              </Typography>
            </Box>
            <Switch
              checked={readerSettings.pageTurnEnabled}
              onChange={(event: ChangeEvent<HTMLInputElement>) => setReaderSettings((current) => ({ ...current, pageTurnEnabled: event.target.checked }))}
              slotProps={{ input: { "aria-label": t("reader.settings.pageTurnAriaLabel") } }}
              sx={{ ml: "auto" }}
            />
          </Stack>}
        </Box>
        <Divider />
        <Typography variant="caption" color="text.secondary" sx={{ px: 2, pt: 1.5, display: "block" }}>{t("reader.settings.themeSection")}</Typography>
        <MenuItem selected={followsSystemTheme} onClick={followSystem}>
          <Box sx={{ width: 24, display: "inline-flex", justifyContent: "center", mr: 1.5 }}><SystemThemeOutlined /></Box>
          {t("nav.theme.followSystem")}{followsSystemTheme && <CheckRounded sx={{ ml: "auto" }} />}
        </MenuItem>
        {(Object.keys(humiteThemeOptions) as ReaderTheme[]).map((key) => {
          const selected = !followsSystemTheme && readerTheme === key;
          return <MenuItem key={key} selected={selected} onClick={() => setHumiteTheme(key)}>
            <Box sx={{ width: 24, height: 24, borderRadius: "50%", bgcolor: humiteThemeOptions[key].reader.background, border: 1, borderColor: "divider", mr: 1.5 }} />
            {getThemeLabel(key, locale)}{selected && <CheckRounded sx={{ ml: "auto" }} />}
          </MenuItem>;
        })}
      </Menu>

      <Drawer anchor="right" title={notesTitle} closeLabel={t("reader.notes.closeAriaLabel", { title: notesTitle })} open={notesOpen} onClose={() => setNotesOpen(false)} afterOpenChange={(opened: boolean) => { if (opened) focusCurrentNote(); }} slotProps={{ paper: { sx: { width: { xs: `calc(100vw - ${tokens.spacing[6]}px)`, sm: 390 }, maxWidth: "100vw" } } }}>
        <Box role="complementary" sx={{ width: "100%", maxWidth: "100%", height: "100%", overflowY: "auto", overscrollBehavior: "contain", p: { xs: 2, sm: 3 } }}>
          {guest ? null : annotations.length === 0 ? <EmptyState compact title={t("ui.emptyState.annotations")} /> : <Stack spacing={2}>
            {annotationGroups.map(({ annotation: item, ids, notes }) => {
              const typeLabel = annotationLabel(item, t);
              return <Card key={item.id} variant="outlined" sx={{ minWidth: 0, overflow: "hidden" }}>
                <Box role="group" aria-label={focusedNoteId === item.id ? t("reader.notes.currentNoteAriaLabel") : t("reader.notes.noteAriaLabel")} aria-current={focusedNoteId === item.id ? "true" : undefined} tabIndex={-1} ref={focusedNoteId === item.id ? focusedNoteRef : undefined} sx={{ p: `${tokens.spacing[3]}px`, minWidth: 0 }}>
                <Chip size="small" label={typeLabel} sx={{ mb: `${tokens.spacing[3]}px` }} />
                <Box role="region" aria-label={t("reader.notes.contentAriaLabel", { label: typeLabel })} tabIndex={0} sx={{ maxHeight: `min(40dvh, ${tokens.spacing[24] * 2}px)`, overflowY: "auto", overscrollBehavior: "contain", overflowWrap: "anywhere", minWidth: 0 }}>
                {item.quote && <Typography sx={{ fontFamily: tokens.typography.fontFamily.display }}><Box component="span" sx={{ ...(item.style === "HIGHLIGHT" ? readerHighlightStyle(item.color, currentTheme) : {}), borderRadius: "var(--radius-md)", boxDecorationBreak: "clone" }}>“{item.quote}”</Box></Typography>}
                {notes.length > 0 && <AnnotationNoteMarkdown markdown={notes.join("\n\n")} sx={{ mt: 1, color: "text.secondary", overflowWrap: "anywhere" }} />}
                </Box>
                <Divider sx={{ mt: `${tokens.spacing[2]}px` }} />
                <Stack direction="row" sx={{ mt: `${tokens.spacing[2]}px`, gap: `${tokens.spacing[2]}px`, flexWrap: "wrap" }}>
                  <Button size="small" disabled={!item.locator} onClick={() => { jumpTo(item.locator); setNotesOpen(false); }}>{t("reader.notes.returnToText")}</Button>
                  {canAnnotate && item.locator && item.quote && <Button size="small" onClick={() => { setSelection({ quote: item.quote!, locator: item.locator!, x: 0, y: 0, placement: "BELOW" }); setNote(notes.join("\n\n")); setHighlightColor(highlightColorPresets.find(preset => preset.hex === annotationColorHex(item.color))?.value ?? "YELLOW"); setNoteComposerOpen(true); setNotesOpen(false); }}>{t("reader.notes.editButton")}</Button>}
                  {canAnnotate && <Button size="small" color="error" onClick={() => void removeFromNotes(ids)}>{t("reader.notes.deleteButton")}</Button>}
                </Stack>
                </Box>
              </Card>;
            })}
          </Stack>}
        </Box>
      </Drawer>
      <Drawer anchor="left" title={tocItems.length > 0 ? t("reader.toc.title") : t("reader.bookmarks.title")} closeLabel={tocItems.length > 0 ? t("reader.toc.closeLabel") : t("reader.bookmarks.closeLabel")} open={tocOpen} onClose={() => setTocOpen(false)} slotProps={{ paper: { sx: { width: { xs: `calc(100vw - ${tokens.spacing[6]}px)`, sm: 360 }, maxWidth: "100vw" } } }}>
        <Box role="navigation" aria-label={tocItems.length > 0 ? source ? t("reader.toc.articleAriaLabel") : t("reader.toc.bookAriaLabel") : t("reader.bookmarks.ariaLabel")} sx={{ width: "100%", maxWidth: "100%", height: "100%", overflowY: "auto", overscrollBehavior: "contain", p: 0 }}>
          {tocItems.length === 0 && bookmarks.length === 0 && <EmptyState compact title={t("reader.toc.empty")} />}
          <List sx={{ p: 0 }}>
            {tocItems.map((item, index) => <Box key={`${item.href}-${index}`} sx={{ display: "flex", alignItems: "center" }}>
              <ListItemButton onClick={() => { jumpTo(item.href); setTocOpen(false); }} sx={{ flex: 1, minWidth: 0, pl: { xs: 2 + Math.min(item.depth, 3) * 2, sm: 3 + Math.min(item.depth, 3) * 2 }, pr: { xs: 2, sm: 3 } }}><ListItemText primary={item.label} /></ListItemButton>
              {bookmarks.map((saved, bookmarkIndex) => bookmarkSections[bookmarkIndex] === index && <Tooltip key={saved.id} title={t("reader.bookmarks.jumpTitle", { label: item.label })}><IconButton aria-label={t("reader.bookmarks.jumpAriaLabel", { label: item.label, index: bookmarkIndex + 1 })} color="primary" onClick={() => { jumpTo(saved.locator); setTocOpen(false); }}><BookmarkRounded /></IconButton></Tooltip>)}
            </Box>)}
            {bookmarks.map((saved, index) => bookmarkSections[index] < 0 && <ListItemButton key={saved.id} onClick={() => { jumpTo(saved.locator); setTocOpen(false); }}>
              <BookmarkRounded color="primary" /><ListItemText primary={bookmarkLabel(saved.locator, index, locale)} />
            </ListItemButton>)}
          </List>
        </Box>
      </Drawer>
      <Snackbar open={Boolean(notice)} autoHideDuration={3500} onClose={() => setNotice("")} message={notice} />
    </Box>
  );
}

// 仅为已登录且书籍加载成功的阅读累计时间；离开时提交最多 60 秒的本次增量。
// Track time only for signed-in readers after successful book load; leaving flushes the current delta capped at 60 seconds.
function useReadingTimeTracking(bookId: string, enabled: boolean) {
  const lastRecordedAt = useRef(Date.now());

  useEffect(() => {
    if (!enabled || !bookId) return;
    lastRecordedAt.current = Date.now();
    const flush = (includeElapsedBeforeLeaving = false) => {
      const now = Date.now();
      const elapsedSeconds = Math.min(60, Math.floor((now - lastRecordedAt.current) / 1000));
      const active = includeElapsedBeforeLeaving || (document.visibilityState === "visible" && document.hasFocus());
      lastRecordedAt.current = now;
      if (active && elapsedSeconds > 0) return api.recordReadingTime(bookId, elapsedSeconds).catch(() => undefined);
    };
    const unregister = registerSessionSaver(() => flush(true));
    const interval = window.setInterval(() => { void flush(); }, 30_000);
    const handleBlur = () => flush(true);
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") flush(true);
      else lastRecordedAt.current = Date.now();
    };
    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      unregister();
      window.clearInterval(interval);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", handleVisibility);
      flush(true);
    };
  }, [bookId, enabled]);
}

function AnnotationToolButton({ label, icon, disabled, onClick }: { label: string; icon: React.ReactNode; disabled: boolean; onClick: () => void }) {
  return (
    <ButtonBase className="reader-annotation-action" aria-label={label} disabled={disabled} onClick={onClick} sx={{ minWidth: { xs: 68, sm: 76 }, minHeight: 52, px: 1, borderRadius: 1.5, flexDirection: "column", gap: 0.375, color: "inherit", "&:hover": { bgcolor: "action.hover" }, "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 } }}>
      {icon}
      <Typography component="span" variant="caption" sx={{ lineHeight: 1.2, whiteSpace: "nowrap" }}>{label}</Typography>
    </ButtonBase>
  );
}

function AnnotationColorSwatches({ value, onChange, disabled, compact = false, applyImmediately = false }: { value: HighlightColor; onChange: (color: HighlightColor) => void; disabled: boolean; compact?: boolean; applyImmediately?: boolean }) {
  const { t, locale } = useI18n();
  const presets = getHighlightColorPresets(locale);
  return (
    <Stack direction="row" spacing={compact ? 1 : 0.75} sx={{ alignItems: "center", justifyContent: compact ? "flex-start" : "center", px: compact ? 0 : 1, py: compact ? 1.25 : 1 }}>
      {!compact && <Typography variant="caption" color="text.secondary" sx={{ mr: 0.25 }}>{applyImmediately ? t("reader.annotations.quickHighlightLabel") : t("reader.annotations.colorLabel")}</Typography>}
      {presets.map((preset) => (
        <Tooltip key={preset.value} title={applyImmediately ? t("reader.annotations.quickHighlightSwatchTooltip", { color: preset.label }) : t("reader.annotations.highlightSwatchTooltip", { color: preset.label })}>
          <ButtonBase
            className="reader-annotation-swatch"
            aria-label={applyImmediately ? t("reader.annotations.quickSwatchAriaLabel", { color: preset.label }) : t("reader.annotations.selectSwatchAriaLabel", { color: preset.label })}
            aria-pressed={applyImmediately ? undefined : value === preset.value}
            disabled={disabled}
            onClick={() => onChange(preset.value)}
            sx={{
              width: compact ? 30 : 28,
              height: compact ? 30 : 28,
              borderRadius: "50%",
              bgcolor: preset.hex,
              border: "2px solid",
              borderColor: !applyImmediately && value === preset.value ? "text.primary" : "divider",
              boxShadow: !applyImmediately && value === preset.value ? `0 0 0 2px ${preset.hex}66` : "none",
              color: tokens.color.primitive.ink800,
              transition: "transform 120ms ease, border-color 120ms ease",
              "&:hover": { transform: "scale(1.08)" },
              "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
            }}
          >
            {!applyImmediately && value === preset.value && <CheckRounded sx={{ fontSize: 17 }} />}
          </ButtonBase>
        </Tooltip>
      ))}
    </Stack>
  );
}

function annotationLabel(annotation: Annotation, t: ReturnType<typeof useI18n>["t"]) {
  if (annotation.type === "NOTE") return t("reader.annotations.noteType");
  return t(`reader.annotations.styles.${annotation.style}`);
}

function renderAnnotatedText(paragraph: string, annotations: Annotation[], theme: AnnotationTextTheme, viewNoteAriaLabel: string) {
  const ranges = annotations
    .filter((annotation) => annotation.quote && paragraph.includes(annotation.quote))
    .map((annotation) => ({ annotation, start: paragraph.indexOf(annotation.quote!), end: paragraph.indexOf(annotation.quote!) + annotation.quote!.length }))
    .sort((left, right) => left.start - right.start || right.end - left.end)
    .filter((range, index, all) => index === 0 || range.start >= all[index - 1].end);
  if (ranges.length === 0) return paragraph;

  const pieces: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(({ annotation, start, end }) => {
    if (start > cursor) pieces.push(paragraph.slice(cursor, start));
    const style = annotation.style;
    pieces.push(
      <Box
        component="mark"
        key={annotation.id}
        data-annotation-id={annotation.id}
        role={annotation.note?.trim() ? "button" : undefined}
        aria-label={annotation.note?.trim() ? viewNoteAriaLabel : undefined}
        tabIndex={annotation.note?.trim() ? 0 : undefined}
        data-highlight-color={annotation.color ?? "YELLOW"}
        sx={{
          ...(style === "HIGHLIGHT" ? readerHighlightStyle(annotation.color, theme) : { color: "inherit", background: "transparent" }),
          borderRadius: style === "HIGHLIGHT" ? "var(--radius-md)" : 0,
          fontWeight: style === "BOLD" ? 700 : "inherit",
          textDecoration: style === "UNDERLINE" ? "underline" : "none",
          textDecorationColor: style === "UNDERLINE" ? annotationColorHex(annotation.color) : undefined,
          textDecorationThickness: style === "UNDERLINE" ? "3px" : undefined,
          textUnderlineOffset: style === "UNDERLINE" ? "4px" : undefined,
          textDecorationSkipInk: style === "UNDERLINE" ? "none" : undefined,
          boxDecorationBreak: "clone",
          cursor: annotation.note?.trim() ? "pointer" : undefined,
        }}
      >
        {paragraph.slice(start, end)}
      </Box>,
    );
    cursor = end;
  });
  if (cursor < paragraph.length) pieces.push(paragraph.slice(cursor));
  return pieces;
}

function DemoPagedSurface({ bookTitle, format, theme, night, fontFamily, fontSize, pageTurnEnabled, paragraphs, annotations, hasSelection = false, onToggleChrome, onMouseUp, onAnnotationActivate }: { bookTitle: string; format: "EPUB" | "PDF"; theme: { background: string; foreground: string; muted: string }; night: boolean; fontFamily: string; fontSize: number; pageTurnEnabled: boolean; paragraphs: string[]; annotations: Annotation[]; hasSelection?: boolean; onToggleChrome?: () => void; onMouseUp: () => void; onAnnotationActivate: (id: string, rect?: DOMRect) => void }) {
  const { t } = useI18n();
  const frameRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!frameRef.current) return;
    return bindAnnotationNoteActivation(frameRef.current, id => annotations.find(item => item.id === id), onAnnotationActivate);
  }, [annotations, onAnnotationActivate]);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchHadSelectionRef = useRef(false);
  const lastTouchEndAtRef = useRef(0);
  const mouseStartRef = useRef<{ x: number; y: number } | null>(null);
  const mouseHadSelectionRef = useRef(false);
  const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
  const pageLayout = useReaderPageLayout(pageSurfaceRef);
  const wideSpread = pageLayout?.spread ?? false;
  const columnWidth = pageLayout?.columnWidth ?? null;
  const columnGap = pageLayout?.columnGap ?? tokens.layout.readerPageGap;
  const pageStride = pageLayout?.pageStride ?? 0;
  const pagePadding = pageLayout?.pagePadding ?? tokens.spacing[5];
  const annotationRevision = useMemo(
    () => annotations.map((annotation) => `${annotation.id}:${annotation.updatedAt ?? annotation.createdAt}:${annotation.style}:${annotation.color ?? ""}`).join(","),
    [annotations],
  );
  const pageSnapshotKey = `${bookTitle}:${format}:${pageIndex}:${pageCount}:${wideSpread}:${theme.background}:${theme.foreground}:${fontSize}:${fontFamily}:${annotationRevision}`;
  const { turnPage, turning } = usePageTurnTransition(
    pageSurfaceRef,
    pageTurnEnabled,
    { spread: wideSpread, snapshotKey: pageSnapshotKey },
  );

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || columnWidth === null) return;
    const measure = () => {
      const visibleColumns = wideSpread ? 2 : 1;
      const totalColumns = Math.max(1, Math.round((frame.scrollWidth + columnGap) / (columnWidth + columnGap)));
      const nextCount = Math.max(1, Math.ceil(totalColumns / visibleColumns));
      setPageCount(nextCount);
      setPageIndex((current) => Math.min(current, nextCount - 1));
    };
    const timer = window.setTimeout(measure, 0);
    return () => window.clearTimeout(timer);
  }, [columnGap, columnWidth, fontFamily, fontSize, pageLayout?.articleWidth, paragraphs, wideSpread]);

  const goPrevious = useCallback(() => {
    if (pageIndex > 0) void turnPage("PREVIOUS", () => setPageIndex((current) => Math.max(0, current - 1)));
  }, [pageIndex, turnPage]);
  const goNext = useCallback(() => {
    if (pageIndex < pageCount - 1) void turnPage("NEXT", () => setPageIndex((current) => Math.min(pageCount - 1, current + 1)));
  }, [pageCount, pageIndex, turnPage]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableReaderTarget(event.target)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrevious();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goNext, goPrevious]);

  const resolveTapZone = (clientX: number, fallbackElement: EventTarget | null) => {
    const surface = pageSurfaceRef.current;
    const surfaceRect = surface?.getBoundingClientRect();
    if (surfaceRect && surfaceRect.width > 0) return classifyReaderTapZone(clientX, surfaceRect.left, surfaceRect.width);
    const fallbackRect = fallbackElement instanceof Element ? fallbackElement.getBoundingClientRect() : undefined;
    if (fallbackRect && fallbackRect.width > 0) return classifyReaderTapZone(clientX, fallbackRect.left, fallbackRect.width);
    return classifyReaderTapZone(clientX, 0, 0);
  };
  const isReadingSurfaceTap = (target: EventTarget | null, currentTarget: EventTarget | null) => {
    const surface = pageSurfaceRef.current;
    if (!surface || target === currentTarget) return true;
    const node = target as Node | null;
    return Boolean(node && surface.contains(node));
  };
  const triggerTapZone = (clientX: number, target: EventTarget | null, currentTarget: EventTarget | null) => {
    if (!onToggleChrome) return;
    if (!isReadingSurfaceTap(target, currentTarget) || isReaderInteractiveTapTarget(target)) return;
    const zone = resolveTapZone(clientX, currentTarget);
    if (zone === "PREVIOUS") goPrevious();
    else if (zone === "NEXT") goNext();
    else onToggleChrome();
  };
  const handleTouchStart = (event: TouchEvent) => {
    if (event.touches && event.touches.length > 1) {
      touchStartRef.current = null;
      touchHadSelectionRef.current = false;
      return;
    }
    const touch = event.changedTouches[0];
    touchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
    touchHadSelectionRef.current = hasSelection || hasReaderTextSelection();
  };
  const handleTouchEnd = (event: TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const activeSelection = hasSelection || touchHadSelectionRef.current || hasReaderTextSelection();
    touchHadSelectionRef.current = false;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    lastTouchEndAtRef.current = Date.now();
    const endX = touch.clientX;
    const endY = touch.clientY;
    if (isReaderHorizontalSwipe({ startX: start.x, startY: start.y, endX, endY, hasSelection: activeSelection })) {
      if (endX < start.x) goNext();
      else goPrevious();
      return;
    }
    if (onToggleChrome && Math.hypot(endX - start.x, endY - start.y) < 10 && !activeSelection) {
      triggerTapZone(endX, event.target, event.currentTarget);
    }
  };
  const handleMouseDown = (event: MouseEvent) => {
    if (!onToggleChrome || event.button !== 0) return;
    mouseStartRef.current = { x: event.clientX, y: event.clientY };
    mouseHadSelectionRef.current = hasSelection || hasReaderTextSelection();
  };
  const handleClick = (event: MouseEvent) => {
    const start = mouseStartRef.current;
    mouseStartRef.current = null;
    const activeSelection = hasSelection || mouseHadSelectionRef.current || hasReaderTextSelection();
    mouseHadSelectionRef.current = false;
    if (!onToggleChrome) return;
    if (Date.now() - lastTouchEndAtRef.current < 700) return;
    if (event.defaultPrevented || event.button !== 0) return;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 10) return;
    if (activeSelection) return;
    triggerTapZone(event.clientX, event.target, event.currentTarget);
  };

  return (
    <Stack className="reader-viewport" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd} onMouseDown={onToggleChrome ? handleMouseDown : undefined} onClick={onToggleChrome ? handleClick : undefined} sx={{ height: "100%", minHeight: 0, overflow: "hidden", bgcolor: theme.background, color: theme.foreground }}>
      <Stack direction="row" sx={{ ...readerWidthSx, flex: `0 0 ${tokens.layout.readerControlHeight}px`, minHeight: tokens.layout.readerControlHeight, alignItems: "center", justifyContent: "center", gap: 1, overflowX: "auto", borderBottom: 1, borderColor: "divider" }}>
        <Button color="inherit" startIcon={<NavigateBeforeRounded />} disabled={turning || pageIndex <= 0} onClick={goPrevious}>{t("reader.demo.prevPage")}</Button>
        <Typography variant="body2" sx={{ minWidth: 0, flex: "1 1 auto", textAlign: "center", whiteSpace: "nowrap", color: theme.muted }}>{t("reader.demo.pageIndicator", { current: pageIndex + 1, total: pageCount })}</Typography>
        <Button color="inherit" endIcon={<NavigateNextRounded />} disabled={turning || pageIndex >= pageCount - 1} onClick={goNext}>{t("reader.demo.nextPage")}</Button>
      </Stack>
      <Box ref={pageSurfaceRef} className="reader-page-turn-surface" data-reader-spread={wideSpread} sx={{ position: "relative", flex: "1 1 auto", height: "100%", minHeight: 0, ...readerWidthSx, overflow: "hidden", bgcolor: theme.background, backfaceVisibility: "hidden", transformStyle: "preserve-3d", willChange: turning ? "transform, opacity, filter, clip-path" : "auto" }}>
        <Box sx={{ height: "100%", width: pageLayout ? `${pageLayout.articleWidth}px` : "100%", maxWidth: "100%", mx: "auto", overflow: "hidden" }}>
        <Box ref={frameRef} component="article" className="reader-paged-text" aria-label={t("reader.demo.articleAriaLabel", { format })} onMouseUp={onMouseUp} onTouchEnd={onMouseUp} style={{ transform: columnWidth === null ? `translateX(-${pageIndex * 100}%)` : `translateX(-${pageIndex * pageStride}px)` }} sx={{ height: "100%", width: pageLayout ? `${pageLayout.articleWidth}px` : "100%", maxWidth: "100%", mx: "auto", overflow: "visible", transition: "none", columnCount: "auto", columnWidth: columnWidth === null ? "auto" : `${columnWidth}px`, columnGap: `${columnGap}px`, columnFill: "auto", direction: "ltr", writingMode: "horizontal-tb", textOrientation: "mixed", unicodeBidi: "normal", px: `${pagePadding}px`, pt: `${tokens.spacing[6]}px`, pb: `${tokens.spacing[6]}px`, fontFamily, fontSize, lineHeight: 1.95, color: theme.foreground, background: theme.background, "& > *": { breakInside: "auto" }, "& h1, & h2": { breakInside: "avoid" } }}>
          <Typography variant="overline" component="p" sx={{ color: theme.muted, letterSpacing: ".18em" }}>{format === "EPUB" ? t("reader.demo.chapterLabel") : bookTitle}</Typography>
          <Typography component="h1" variant="h2" color="inherit" sx={{ mt: 2, mb: 5, fontFamily: "inherit" }}>{format === "EPUB" ? t("reader.demo.epubTitle") : t("reader.demo.pdfTitle")}</Typography>
          {paragraphs.map((paragraph, index) => <Typography component="p" key={paragraph} sx={{ fontFamily: "inherit", fontSize: "inherit", lineHeight: 1.95, mb: "1.55em", textIndent: index === 0 ? 0 : "2em", "&::first-letter": index === 0 ? { float: "left", fontSize: "3.5em", lineHeight: 0.9, pr: 1.2, color: "primary.main" } : undefined }}>{renderAnnotatedText(paragraph, annotations, theme, t("reader.annotations.viewNoteAriaLabel"))}</Typography>)}
          <Divider sx={{ borderColor: night ? "rgba(255,255,255,.14)" : "divider", my: 5 }} />
          {format !== "PDF" && <Typography variant="caption" component="p" sx={{ textAlign: "center", color: theme.muted, breakInside: "avoid" }}>{t("reader.demo.chapterEnd")}</Typography>}
        </Box>
        </Box>
        <PageTurnShade />
      </Box>
    </Stack>
  );
}
