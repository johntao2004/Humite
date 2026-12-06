import { fileFingerprint } from "../features/uploads/file-fingerprint";
import { ThemaSubjectField } from "./ThemaSubjectField";
import { formatLanguages } from "../domain/languages";
import { formatPublicationDate } from "../domain/publication-date";
import { BookCover } from "./BookCover";
import { hasIncompleteIdentifier, normalizeIdentifiers } from "./BookIdentifiersField";
import { MetadataEditorForm } from "./MetadataEditorForm";
import type { ContentMetadataSource } from "./BookContentSuggestionButton";
import { useCoverCrop } from "./CoverCropDialog";
import { useNavigate } from "react-router-dom";
import { randomId } from "../utils/random-id";
import { CloudUploadOutlined } from "@/ui/icons";
import { DeleteOutlineRounded } from "@/ui/icons";
import { InsertDriveFileOutlined } from "@/ui/icons";
import { WarningAmberRounded } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Box, Stack, Typography } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Chip } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { Dialog } from "@/ui/overlays";
import { DialogActions } from "@/ui/overlays";
import { DialogContent } from "@/ui/overlays";
import { DialogTitle } from "@/ui/overlays";
import { IconButton } from "@/ui/buttons";
import { LinearProgress } from "@/ui/feedback";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import type { BookIdentifier, BookMetadataDraft, BookUpload, LibraryRoot, MetadataCandidate } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { formatNumber } from "../i18n/format";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import { useIsMobileViewport } from "../hooks/useIsMobileViewport";
import { tokens } from "../theme/tokens";
import { usePermissions } from "../auth/permissions";
import { useBookUploadMetadataAutosave } from "./useBookUploadMetadataAutosave";

type LocalUploadError =
  | { kind: "key"; key: "duplicateDraft" | "duplicateCatalog" | "duplicateCatalogDot" | "processFailed" | "operationFailed" }
  | { kind: "raw"; message: string };

interface LocalUpload {
  id: string;
  file: File;
  progress: number;
  state: "QUEUED" | "CHECKING" | "UPLOADING" | "UPLOADED" | "FAILED";
  uploadId?: string;
  error?: LocalUploadError;
}

export function BookUploadDialog({ open, initialRootId, onClose }: {
  open: boolean; initialRootId?: string; publishToDisplay?: boolean;
  onClose: () => void; onCompleted: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isMobile = useIsMobileViewport();
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const hashAbort = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    hashAbort.current = controller;
    return () => controller.abort();
  }, []);
  const [local, setLocal] = useState<LocalUpload[]>([]);
  const [freshUploadIds, setFreshUploadIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [messageKey, setMessageKey] = useState<"" | "acceptedFormatsError" | "maxBatchError">("");
  const rootsQuery = useQuery({ queryKey: ["library-roots", locale], queryFn: () => api.listLibraryRoots(), enabled: open });
  const pendingQuery = useQuery({ queryKey: ["book-uploads", user?.id, locale], queryFn: api.listBookUploads, enabled: open && Boolean(user?.id) });
  const writableRoots = useMemo(() => (rootsQuery.data ?? []).filter(isWritable), [rootsQuery.data]);
  const rootId = (writableRoots.find(root => root.id === initialRootId) ?? writableRoots[0])?.id ?? "";
  const completedIds = local.filter(item => item.state === "UPLOADED" && item.uploadId).map(item => item.uploadId!);
  const pendingIds = (pendingQuery.data ?? []).filter(item => ["READY_FOR_REVIEW", "INSPECTING", "ENRICHING"].includes(item.status)).map(item => item.id);
  const editIds = [...new Set([...completedIds, ...pendingIds])];


  // 两个工作循环共享队列游标，限制并发传输；UPLOADED 表示传输成功，尚需校对入库。
  // Two workers share a queue cursor to bound transfers; UPLOADED means transfer success, still requiring review and commit.
  const start = async (queue: LocalUpload[]) => {
    if (!rootId || uploading.current || !queue.length) return;
    uploading.current = true;
    setBusy(true);
    let cursor = 0;
    const signal = hashAbort.current.signal;
    // Serialize equal content within this batch, even when filenames differ.
    const checkedTransfers = new Map<string, Promise<"CATALOG" | "DRAFT" | null>>();
    const worker = async () => {
      while (cursor < queue.length && !signal.aborted) {
        const item = queue[cursor++];
        setLocal(current => patchLocal(current, item.id, { state: "CHECKING", progress: 0, error: undefined }));
        let settle: ((result: "CATALOG" | "DRAFT" | null) => void) | undefined;
        try {
          const fingerprint = await fileFingerprint(item.file, progress => setLocal(current => patchLocal(current, item.id, { progress })), signal);
          signal.throwIfAborted();
          const previous = checkedTransfers.get(fingerprint);
          const existingMatch = previous ? await previous : null;
          signal.throwIfAborted();
          if (existingMatch) {
            const key = existingMatch === "DRAFT" ? "duplicateDraft" : "duplicateCatalog";
            setLocal(current => patchLocal(current, item.id, { state: "FAILED", error: { kind: "key", key } }));
            continue;
          }
          checkedTransfers.set(fingerprint, new Promise(resolve => { settle = resolve; }));
          const precheck = await api.precheckBookUpload({ fingerprint, sizeBytes: item.file.size });
          signal.throwIfAborted();
          if (precheck.match !== "NONE") {
            settle?.(precheck.match);
            const key = precheck.match === "DRAFT" ? "duplicateDraft" : "duplicateCatalog";
            setLocal(current => patchLocal(current, item.id, { state: "FAILED", error: { kind: "key", key } }));
            continue;
          }
          setLocal(current => patchLocal(current, item.id, { state: "UPLOADING", progress: 0 }));
          const session = await api.createBookUpload({ libraryRootId: rootId, filename: item.file.name, sizeBytes: item.file.size });
          const received = await api.uploadBookContent(session.id, item.file, progress => setLocal(current => patchLocal(current, item.id, { progress })));
          if (received.status === "DUPLICATE") {
            const error: LocalUploadError = received.errorDetail
              ? { kind: "raw", message: received.errorDetail }
              : { kind: "key", key: "duplicateCatalogDot" };
            setLocal(current => patchLocal(current, item.id, { state: "FAILED", error }));
            continue;
          }
          if (received.status === "FAILED") {
            const error: LocalUploadError = received.errorDetail
              ? { kind: "raw", message: received.errorDetail }
              : { kind: "key", key: "processFailed" };
            setLocal(current => patchLocal(current, item.id, { state: "FAILED", error }));
            continue;
          }
          settle?.("DRAFT");
          setFreshUploadIds(current => [...current, session.id]);
          setLocal(current => patchLocal(current, item.id, { uploadId: session.id, state: "UPLOADED", progress: 100 }));
        } catch (reason) {
          setLocal(current => patchLocal(current, item.id, { state: "FAILED", error: localError(reason) }));
        } finally { settle?.(null); }
      }
    };
    try { await Promise.all([worker(), worker()]); }
    finally {
      try {
        if (user?.id) await queryClient.invalidateQueries({ queryKey: ["book-uploads"] });
      } finally {
        uploading.current = false;
        setBusy(false);
      }
    }
  };
  const addFiles = (files: FileList | File[]) => {
    if (uploading.current || !rootId) return;
    const accepted = Array.from(files).filter(file => /\.(epub|pdf)$/i.test(file.name));
    setMessageKey(accepted.length !== files.length ? "acceptedFormatsError" : accepted.length > 20 ? "maxBatchError" : "");
    const queue: LocalUpload[] = accepted.slice(0, 20).map(file => ({ id: randomId(), file, progress: 0, state: "QUEUED" }));
    setLocal(current => [...current, ...queue]);
    void start(queue);
  };
  const edit = () => {
    onClose();
    setLocal([]);
    navigate(`/library/uploads/${editIds[0]}?${new URLSearchParams({ next: editIds.slice(1).join(",")})}`, { state: { freshUploadIds: completedIds.filter(id => freshUploadIds.includes(id)) } });
    setFreshUploadIds([]);
  };
  const uploadPromptLabel = isMobile ? t("metadata.upload.promptMobile") : t("metadata.upload.promptDesktop");
  const footerActionSx = isMobile ? { minHeight: tokens.layout.touchTarget } : undefined;
  return <Dialog open={open} onClose={busy ? undefined : () => { setFreshUploadIds([]); onClose(); }} fullWidth maxWidth="sm">
    <DialogTitle>{t("metadata.upload.dialogTitle")}</DialogTitle>
    <DialogContent>
      <Stack spacing={2}>
        {rootId && <Typography color="text.secondary">{t("metadata.upload.rootFreeSpace", { free: formatBytes(writableRoots.find(root => root.id === rootId)?.freeBytes, locale) })}</Typography>}
        {rootsQuery.isError && <Alert severity="error">{t("metadata.upload.rootLoadError")}</Alert>}
        {!rootsQuery.isPending && writableRoots.length === 0 && <Alert severity="warning">{t("metadata.upload.noWritableRoot")}</Alert>}
        <Box
          role="button"
          aria-label={uploadPromptLabel}
          aria-disabled={busy || !rootId}
          tabIndex={busy || !rootId ? -1 : 0}
          onClick={() => {
            if (!busy && rootId) fileInput.current?.click();
          }}
          onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
            if ((event.key === "Enter" || event.key === " ") && !busy && rootId) {
              event.preventDefault();
              fileInput.current?.click();
            }
          }}
          onDragOver={(event: DragEvent<HTMLDivElement>) => event.preventDefault()}
          onDrop={(event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            addFiles(event.dataTransfer.files);
          }}
          sx={{
            bgcolor: "background.default",
            p: 2,
            textAlign: "center",
            cursor: busy || !rootId ? "default" : "pointer",
            ...(isMobile
              ? {
                  border: "1.5px dashed",
                  borderColor: "divider",
                  borderRadius: 2,
                  minHeight: 136,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 0.5,
                }
              : {}),
            "&:focus-visible": { outline: "none", boxShadow: tokens.shadow.focus },
          }}
        >
          <CloudUploadOutlined color="primary" sx={{ fontSize: 42 }} />
          <Typography variant="h5">{uploadPromptLabel}</Typography>
          <Typography color="text.secondary">{t("metadata.upload.maxBatchHint")}</Typography>
          <input
            ref={fileInput}
            onClick={(event) => event.stopPropagation()}
            hidden
            multiple
            type="file"
            accept=".epub,.pdf,application/epub+zip,application/pdf"
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </Box>
        {local.length > 0 && <LocalQueue items={local} onRemove={id => setLocal(current => current.filter(item => item.id !== id))} />}
        {!busy && editIds.length > 0 && <Alert severity="success">{t("metadata.upload.uploadedBanner")}</Alert>}
        {messageKey && <Alert severity="warning">{t(`metadata.upload.${messageKey}`)}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions>
      {!busy && editIds.length > 0 ? <Button variant="contained" fullWidth={isMobile} sx={footerActionSx} onClick={edit}>{t("metadata.upload.editInfo")}</Button> : <Button variant="contained" fullWidth={isMobile} sx={footerActionSx} disabled={busy || !rootId} startIcon={busy ? <CircularProgress size={18} /> : undefined} onClick={() => { const failed = local.filter(item => item.state === "FAILED"); if (failed.length) void start(failed); else fileInput.current?.click(); }}>{busy ? t("metadata.upload.uploading") : t("metadata.upload.startUpload")}</Button>}
    </DialogActions>
  </Dialog>;
}

function LocalQueue({ items, onRemove }: { items: LocalUpload[]; onRemove: (id: string) => void }) {
  const { t, locale } = useI18n();
  const stateLabel = (state: LocalUpload["state"]) => {
    if (state === "FAILED") return t("metadata.upload.operationFailed");
    return t(`metadata.upload.queueStates.${state}`);
  };
  const resolveError = (error?: LocalUploadError) => !error ? undefined : error.kind === "raw" ? error.message : t(`metadata.upload.${error.key}`);
  return <Stack spacing={1.25}>{items.map((item) => (
    <Stack key={item.id} direction="row" sx={{ gap: 1.5, alignItems: "center", border: 1, borderColor: "divider", borderRadius: 2, p: 1.5 }}>
      <InsertDriveFileOutlined color={item.state === "FAILED" ? "error" : "action"} />
      <Box sx={{ flex: 1, minWidth: 0 }}><Typography variant="body2" noWrap>{item.file.name}</Typography><Typography variant="caption" color={item.state === "FAILED" ? "error" : "text.secondary"}>{resolveError(item.error) ?? `${formatBytes(item.file.size, locale)} · ${stateLabel(item.state)}`}</Typography>{(item.state === "UPLOADING" || item.state === "CHECKING") && <LinearProgress variant="determinate" value={item.progress} sx={{ mt: 0.75 }} />}</Box>
      {item.state !== "UPLOADING" && item.state !== "CHECKING" && <IconButton aria-label={t("metadata.upload.removeAriaLabel", { name: item.file.name })} onClick={() => onRemove(item.id)}><DeleteOutlineRounded /></IconButton>}
    </Stack>
  ))}</Stack>;
}

type CandidateFieldKey = "title" | "subtitle" | "authors" | "language" | "publisher" | "publishedDate" | "isbn" | "description" | "tags";
type ResultMessageState = { kind: "raw"; message: string } | { kind: "unavailable" } | { kind: "code"; code: string } | null;
type SelectionState = { kind: "none" } | { kind: "saved" } | { kind: "protected"; fields: CandidateFieldKey[] };

export function UploadReview({ upload, onChanged, onCommitted, onCancel, cancelling = false }: { upload: BookUpload; publishToDisplay?: boolean; onChanged: () => Promise<void>; onCommitted: (commitResult: BookUpload) => Promise<void>; onCancel?: () => Promise<void>; cancelling?: boolean }) {
  const { t, locale } = useI18n();
  const { can } = usePermissions();
  const canUpload = can("library.upload");
  const { requestCrop, cropDialog } = useCoverCrop();
  const coverInput = useRef<HTMLInputElement>(null);
  const initialDraft = upload.draftMetadata ?? null;
  const [draft, setDraft] = useState<BookMetadataDraft | null>(initialDraft);
  const draftRef = useRef<BookMetadataDraft | null>(initialDraft);
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<LocalUploadError | null>(null);
  const [completed, setCompleted] = useState(upload.status === "SUCCEEDED");
  const [resultDialogOpen, setResultDialogOpen] = useState(false);
  const [resultDialogBusy, setResultDialogBusy] = useState(false);
  const [resultStatus, setResultStatus] = useState<"idle" | "loading" | "results" | "empty" | "error">("idle");
  const [resultCandidates, setResultCandidates] = useState<MetadataCandidate[] | null>(null);
  const [resultMessageState, setResultMessageState] = useState<ResultMessageState>(null);
  const [selectionState, setSelectionState] = useState<SelectionState>({ kind: "none" });
  const [matchInFlight, setMatchInFlight] = useState(false);
  const resultDialogOpenRef = useRef(false);
  const resultActionId = useRef(0);
  const matchInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const autosave = useBookUploadMetadataAutosave(upload.id, canUpload && upload.status === "READY_FOR_REVIEW" && !completed);

  useEffect(() => {
    // A late initial query may fill a not-yet-ready draft, but same-upload refetches never replace edits.
    if (draftRef.current === null && upload.draftMetadata) {
      draftRef.current = upload.draftMetadata;
      setDraft(upload.draftMetadata);
    }
  }, [upload.id, upload.draftMetadata]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      resultDialogOpenRef.current = false;
      resultActionId.current += 1;
    };
  }, []);

  if (!draft) return <Alert severity="info">{t("metadata.upload.review.preparing")}</Alert>;

  const editable = canUpload && upload.status === "READY_FOR_REVIEW" && !completed;
  const changeDraft = (change: BookMetadataDraft | null | ((current: BookMetadataDraft | null) => BookMetadataDraft | null)) => {
    const next = typeof change === "function" ? change(draftRef.current) : change;
    draftRef.current = next;
    setDraft(next);
    if (next) autosave.schedule(buildAutosaveDraft(next));
  };
  const update = <K extends keyof BookMetadataDraft>(key: K, value: BookMetadataDraft[K]) => changeDraft((current) => current ? ({ ...current, [key]: value, sources: { ...current.sources, [key]: "MANUAL" } }) : current);
  const run = async (action: () => Promise<void>) => { setBusy(true); setErrorState(null); try { await action(); } catch (reason) { setErrorState(localError(reason)); } finally { setBusy(false); } };
  const runAfterFlush = async (action: () => Promise<void>) => run(async () => {
    autosave.pause();
    try { await autosave.flush(); await action(); }
    finally { autosave.resume(); }
  });
  const closeResultDialog = () => {
    resultDialogOpenRef.current = false;
    resultActionId.current += 1;
    setResultDialogOpen(false);
  };
  const openResultDialog = () => {
    if (resultStatus === "idle") {
      const responseError = metadataResponseError(upload);
      setResultCandidates(upload.metadataCandidates);
      setResultStatus(responseError ? "error" : upload.metadataCandidates.length ? "results" : "empty");
      setResultMessageState(responseError);
    }
    resultDialogOpenRef.current = true;
    setResultDialogOpen(true);
  };
  const lookupMetadata = async (refresh: boolean) => {
    if (!editable || matchInFlightRef.current) return;
    matchInFlightRef.current = true;
    resultDialogOpenRef.current = true;
    setResultDialogOpen(true);
    const previousCandidates = resultCandidates ?? upload.metadataCandidates;
    if (!previousCandidates.length) setResultStatus("loading");
    setResultMessageState(null);
    setSelectionState({ kind: "none" });
    setBusy(true);
    setMatchInFlight(true);
    setErrorState(null);
    autosave.pause();
    try {
      await autosave.flush();
      const updated = await api.matchBookUpload(upload.id, { refresh });
      if (!mountedRef.current) return;
      setResultCandidates(updated.metadataCandidates);
      await onChanged();
      if (!mountedRef.current) return;
      const responseError = metadataResponseError(updated);
      if (responseError) {
        setResultMessageState(responseError);
        setResultStatus("error");
      } else {
        setResultStatus(updated.metadataCandidates.length ? "results" : "empty");
      }
    } catch (reason) {
      if (mountedRef.current) {
        setResultMessageState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "unavailable" });
        setResultStatus("error");
      }
    } finally {
      autosave.resume();
      if (mountedRef.current) {
        setBusy(false);
        setMatchInFlight(false);
      }
      matchInFlightRef.current = false;
    }
  };
  const showOrMatch = () => {
    const candidates = resultCandidates ?? upload.metadataCandidates;
    if (candidates.length || resultStatus !== "idle" || metadataResponseError(upload)) openResultDialog();
    else void lookupMetadata(false);
  };
  const useCandidate = async (candidate: MetadataCandidate) => {
    const actionId = ++resultActionId.current;
    setBusy(true);
    setResultDialogBusy(true);
    setResultMessageState(null);
    autosave.pause();
    try {
      await autosave.flush();
      if (actionId !== resultActionId.current || !resultDialogOpenRef.current) return;
      const current = draftRef.current;
      if (!current) return;
      const applied = applyCandidate(current, candidate);
      changeDraft(applied.draft);
      await autosave.flush();
      if (actionId !== resultActionId.current || !resultDialogOpenRef.current) return;
      if (applied.protectedFields.length) {
        setSelectionState({ kind: "protected", fields: applied.protectedFields });
      } else {
        setSelectionState({ kind: "saved" });
      }
      closeResultDialog();
    } catch (reason) {
      if (mountedRef.current && actionId === resultActionId.current && resultDialogOpenRef.current) {
        setResultMessageState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "unavailable" });
      }
    } finally {
      autosave.resume();
      if (mountedRef.current) {
        setBusy(false);
        setResultDialogBusy(false);
      }
    }
  };
  const useCandidateCover = async (candidate: MetadataCandidate) => {
    const actionId = ++resultActionId.current;
    setBusy(true);
    setResultDialogBusy(true);
    setResultMessageState(null);
    autosave.pause();
    try {
      await autosave.flush();
      if (actionId !== resultActionId.current || !resultDialogOpenRef.current) return;
      await api.selectBookUploadCover(upload.id, candidate.id);
      await onChanged();
      if (actionId === resultActionId.current && resultDialogOpenRef.current) closeResultDialog();
    } catch (reason) {
      if (mountedRef.current && actionId === resultActionId.current && resultDialogOpenRef.current) {
        setResultMessageState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "unavailable" });
      }
    } finally {
      autosave.resume();
      if (mountedRef.current) {
        setBusy(false);
        setResultDialogBusy(false);
      }
    }
  };
  const coverChanged = async (file: File) => runAfterFlush(async () => {
    const blob = await requestCrop(file);
    if (!blob) return;
    await api.uploadBookCover(upload.id, blob);
    await onChanged();
  });

  const commit = async () => {
    const currentDraft = draftRef.current;
    if (currentDraft && hasIncompleteIdentifier(currentDraft.identifiers ?? [])) {
      setErrorState({ kind: "raw", message: t("metadata.edit.fields.identifierIncomplete") });
      return;
    }
    setBusy(true);
    setErrorState(null);
    autosave.pause();
    let committed: BookUpload;
    try {
      await autosave.flush();
      committed = await api.commitBookUpload(upload.id, draftRef.current?.publiclyVisible ?? true);
    } catch (reason) {
      autosave.resume();
      setErrorState(localError(reason));
      setBusy(false);
      return;
    }
    autosave.complete();
    setCompleted(true);
    setBusy(false);
    try { await onCommitted(committed); }
    catch (reason) { setErrorState(localError(reason)); }
  };
  const cancel = async () => {
    if (!onCancel) return;
    setBusy(true);
    setErrorState(null);
    autosave.pause();
    try {
      await autosave.flush();
      await onCancel();
      autosave.complete();
    } catch (reason) {
      autosave.resume();
      setErrorState(localError(reason));
      setBusy(false);
    }
  };
  const retrySave = () => { void autosave.flush().catch(() => undefined); };
  const savedSuccessfully = completed || upload.status === "SUCCEEDED";
  const saveStateText = savedSuccessfully
    ? t("metadata.upload.review.saveStateCommitted")
    : autosave.state === "saving"
      ? t("metadata.upload.review.saveStateSaving")
      : autosave.state === "dirty"
        ? t("metadata.upload.review.saveStateDirty")
        : autosave.state === "error"
          ? t("metadata.upload.review.saveStateError", { error: autosave.error })
          : t("metadata.upload.review.saveStateSaved");
  const contentSource: ContentMetadataSource | undefined = upload.status === "SUCCEEDED" && upload.committedBookId
    ? { type: "BOOK", id: upload.committedBookId }
    : upload.status === "READY_FOR_REVIEW" && !completed ? { type: "UPLOAD", id: upload.id } : undefined;

  const visibleCandidates = resultCandidates ?? upload.metadataCandidates;
  const error = !errorState ? "" : errorState.kind === "raw" ? errorState.message : t(`metadata.upload.${errorState.key}`);
  const resultMessage = !resultMessageState
    ? ""
    : resultMessageState.kind === "raw"
      ? resultMessageState.message
      : resultMessageState.kind === "unavailable"
        ? t("metadata.upload.review.matchUnavailable")
        : t("metadata.upload.review.matchCodeError", { code: resultMessageState.code });
  const selectionMessage = selectionState.kind === "none"
    ? ""
    : selectionState.kind === "saved"
      ? t("metadata.upload.review.usedCandidateSaved")
      : t("metadata.upload.review.usedCandidateProtected", {
          fields: selectionState.fields.map(field => candidateFieldLabel(field, t)).join(t("catalog.listSeparator")),
        });
  const protectionKinds = [
    upload.encrypted ? t("metadata.upload.review.protectedEncrypted") : "",
    upload.drmProtected ? t("metadata.upload.review.protectedDrm") : "",
    upload.digitallySigned ? t("metadata.upload.review.protectedSigned") : "",
  ].filter(Boolean).join(locale === "en" ? ", " : "、");

  return <>
  <Stack spacing={2}>
    {cropDialog}
    {!canUpload && <Alert severity="info">{t("metadata.upload.review.noUploadPermission")}</Alert>}
    {upload.similarBookIds.length > 0 && <Alert severity="warning" icon={<WarningAmberRounded />}>{t("metadata.upload.review.similarBooks")}</Alert>}
    {(upload.encrypted || upload.drmProtected || upload.digitallySigned) && <Alert severity="warning">{t("metadata.upload.review.protectedPrefix")}{protectionKinds}{t("metadata.upload.review.protectedSuffix")}</Alert>}
    <MetadataEditorForm showPubliclyVisible actions={<>
      {onCancel && <Button color="error" disabled={!editable || busy || cancelling} onClick={() => void cancel()}>{t("metadata.upload.review.cancelUpload")}</Button>}
      <Button variant="outlined" onClick={showOrMatch} disabled={!editable || busy}>{visibleCandidates.length ? t("metadata.upload.review.onlineMatchCount", { count: visibleCandidates.length }) : t("metadata.upload.review.onlineMatch")}</Button>
      <Button variant="contained" startIcon={busy ? <CircularProgress size={18} color="inherit" /> : undefined} onClick={() => void commit()} disabled={!editable || busy || !draft.title.trim() || draft.authors.length === 0}>{completed || upload.status === "SUCCEEDED" ? t("metadata.upload.review.committedButton") : busy ? t("metadata.upload.review.committingButton") : t("metadata.upload.review.commitButton")}</Button>
    </>} aiEnabled aiContentSource={contentSource} knowledgeDraft={draft.knowledgeDraft} knowledgeTerms={draft.knowledgeTerms}
    onKnowledgeTermsChange={next => changeDraft(current => current ? { ...current, knowledgeTerms: next } : current)}
    onKnowledgeChange={next => changeDraft(current => current ? { ...current, knowledgeDraft: next } : current)} value={{
      title: draft.title, subtitle: draft.subtitle ?? "", authors: draft.authors.join(locale === "en" ? ", " : "，"), translators: draft.translators.join(locale === "en" ? ", " : "，"),
      language: draft.language ?? "", publisher: draft.publisher ?? "", publishedDate: draft.publishedDate ?? "",
      identifiers: draftIdentifiers(draft), rating: draft.rating ?? 0,
      series: draft.series ?? "", seriesIndex: draft.seriesIndex?.toString() ?? "", tags: draft.tags.join(locale === "en" ? ", " : "，"), description: draft.description ?? "", publiclyVisible: draft.publiclyVisible ?? true,
    }} disabled={!editable || busy} onChange={(key, value) => {
      if (key === "publiclyVisible") {
        changeDraft(current => current ? { ...current, publiclyVisible: Boolean(value) } : current);
      } else if (key === "identifiers") {
        const nextIdentifiers = value as BookIdentifier[];
        const firstIsbn = nextIdentifiers.find((entry) => entry.type.trim().toUpperCase() === "ISBN" && entry.value.trim())?.value.trim() || undefined;
        changeDraft(current => current ? {
          ...current,
          identifiers: nextIdentifiers,
          isbn: firstIsbn,
          sources: { ...current.sources, identifiers: "MANUAL", isbn: "MANUAL" },
        } : current);
      } else if (key === "rating") {
        const nextRating = typeof value === "number" && value >= 1 && value <= 5 ? Math.round(value) : undefined;
        update("rating", nextRating);
      } else if (key === "authors" || key === "translators" || key === "tags") {
        update(key, split(String(value)));
      } else if (key === "seriesIndex") {
        update(key, value ? Number(value) : undefined);
      } else {
        update(key, String(value));
      }
    }} extraFields={() => <ThemaSubjectField value={draft.subjectCodes ?? []} disabled={!editable || busy} contentSource={contentSource}
      onChange={codes => update('subjectCodes', codes)} />} coverUrl={upload.coverUrl} coverAlt={t("metadata.upload.review.coverAlt", { title: draft.title })} coverDetails={
        <>
          <Chip label={upload.format} variant="outlined" size="small" sx={{ maxWidth: "100%" }} />
          <Chip label={formatBytes(upload.declaredSizeBytes, locale)} variant="outlined" size="small" sx={{ maxWidth: "100%" }} />
          {(draft.pageCount || draft.wordCount) && (
            <Chip
              label={draft.pageCount ? t("metadata.upload.review.pageCount", { count: formatNumber(draft.pageCount, locale) }) : t("metadata.upload.review.wordCount", { count: formatNumber(draft.wordCount!, locale) })}
              variant="outlined"
              size="small"
              sx={{ maxWidth: "100%" }}
            />
          )}
        </>
    } coverActions={<>
        <Button variant="outlined" disabled={!editable || busy} onClick={() => coverInput.current?.click()}>{t("metadata.upload.review.replaceCover")}</Button>
        <input ref={coverInput} hidden type="file" accept="image/jpeg,image/png,image/webp" disabled={!editable || busy} onChange={(event: ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (file) void coverChanged(file); event.target.value = ""; }} />
    </>} />
    {error && <Alert severity="error">{error}</Alert>}
    {selectionMessage && <Typography variant="body2" color="text.secondary" role="status">{selectionMessage}</Typography>}
    <Stack direction="row" sx={{ alignItems: "center", justifyContent: "flex-end", gap: 1 }}>
      <Typography variant="caption" color={!savedSuccessfully && autosave.state === "error" ? "error" : "text.secondary"} role="status" aria-live="polite">{saveStateText}</Typography>
      {!savedSuccessfully && autosave.state === "error" && <Button size="small" variant="outlined" onClick={retrySave} disabled={busy}>{t("metadata.upload.review.retrySave")}</Button>}
    </Stack>

  </Stack>
  <Dialog open={resultDialogOpen} onClose={resultDialogBusy ? undefined : closeResultDialog} fullWidth maxWidth="sm">
    <DialogTitle>{t("metadata.upload.review.resultDialogTitle")}</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5}>
        {(matchInFlight || resultStatus === "loading") && <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}><CircularProgress size={18} /><Typography variant="body2">{t("metadata.upload.review.matchingProgress")}</Typography></Stack>}
        {resultMessage && <Typography variant="body2" color="error" role="alert">{resultMessage}</Typography>}
        {resultStatus === "empty" && <Typography variant="body2" color="text.secondary">{t("metadata.upload.review.emptyCandidates")}</Typography>}
        {visibleCandidates.map(candidate => <CandidateCard key={`${candidate.provider}-${candidate.id}`} candidate={candidate} draft={draft} disabled={!editable || busy} onUse={() => void useCandidate(candidate)} onCover={candidate.coverUrl ? () => void useCandidateCover(candidate) : undefined} />)}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button variant="outlined" disabled={!editable || busy} onClick={() => void lookupMetadata(true)}>{matchInFlight ? t("metadata.upload.review.matchingAction") : resultMessage ? t("metadata.upload.review.retryMatch") : t("metadata.upload.review.rematch")}</Button>
    </DialogActions>
  </Dialog>
  </>;
}

function CandidateCard({ candidate, draft, onUse, onCover, disabled = false }: { candidate: MetadataCandidate; draft: BookMetadataDraft; onUse: () => void; onCover?: () => void; disabled?: boolean }) {
  const { t, locale } = useI18n();
  const protectedFields = candidateProtectedFields(draft, candidate);
  const titleText = candidate.title ?? t("metadata.upload.candidates.untitled");
  const facts = [
    [t("metadata.edit.fields.authors"), candidate.authors?.filter(Boolean).join(" / ")],
    [t("metadata.edit.fields.publisher"), candidate.publisher],
    [t("metadata.edit.fields.publishedDate"), formatPublicationDate(candidate.publishedDate, locale)],
    [t("metadata.edit.fields.isbn"), candidate.isbn],
    [t("metadata.upload.candidates.edition"), candidate.edition],
    [t("metadata.edit.fields.language"), formatLanguages(candidate.language, locale)],
  ] as const;
  return <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: 2, alignItems: { sm: "center" }, border: 1, borderColor: "divider", borderRadius: 2, p: 2 }}>
    {candidate.coverUrl && <BookCover src={candidate.coverUrl} alt={t("metadata.upload.candidates.coverAlt")} sx={{ width: `${tokens.spacing[12]}px` }} />}
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.75 }}><Typography variant="subtitle2">{titleText}</Typography></Stack>
      <Stack spacing={0.25}>
        {facts.map(([label, value]) => <Typography key={label} variant="caption" color="text.secondary">{t("metadata.upload.candidates.factRow", { label, value: value?.trim() || t("metadata.upload.candidates.notProvided") })}</Typography>)}
      </Stack>
      {protectedFields.length > 0 && <Typography variant="caption" color="warning.main" role="note">{t("metadata.upload.candidates.protectedHint", { fields: protectedFields.map(field => candidateFieldLabel(field, t)).join(t("catalog.listSeparator")) })}</Typography>}
    </Box>
    <Stack direction="row" spacing={1}>{onCover && <Button size="small" disabled={disabled} onClick={onCover}>{t("metadata.upload.candidates.useCover")}</Button>}<Button size="small" variant="contained" aria-label={t("metadata.upload.candidates.useVersionAriaLabel", { title: titleText })} disabled={disabled} onClick={onUse}>{t("metadata.upload.candidates.useVersion")}</Button></Stack>
  </Stack>;
}

function candidateFieldLabel(field: CandidateFieldKey, t: ReturnType<typeof useI18n>["t"]) {
  if (field === "description") return t("metadata.edit.sectionDescription");
  if (field === "tags") return t("metadata.edit.tagsLabel");
  return t(`metadata.edit.fields.${field}`);
}

function applyCandidate(current: BookMetadataDraft, candidate: MetadataCandidate) {
  const draft: BookMetadataDraft = { ...current, sources: { ...current.sources } };
  const protectedFields: CandidateFieldKey[] = [];
  const apply = <K extends CandidateFieldKey>(key: K, value: BookMetadataDraft[K] | undefined) => {
    const hasValue = typeof value === "string" ? Boolean(value.trim()) : Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null;
    if (!hasValue) return;
    const isProtected = key === "isbn"
      ? current.sources.isbn === "MANUAL" || current.sources.identifiers === "MANUAL"
      : current.sources[key] === "MANUAL";
    if (isProtected) {
      protectedFields.push(key);
      return;
    }
    draft[key] = value as BookMetadataDraft[K];
    draft.sources[key] = candidate.provider;
    if (key === "isbn" && typeof value === "string") {
      const trimmedIsbn = value.trim();
      const existing = draftIdentifiers(current);
      const hasIsbn = existing.some((entry) => entry.type.trim().toUpperCase() === "ISBN");
      draft.identifiers = hasIsbn
        ? existing.map((entry) => (entry.type.trim().toUpperCase() === "ISBN" ? { type: "ISBN", value: trimmedIsbn } : entry))
        : [{ type: "ISBN", value: trimmedIsbn }, ...existing];
      draft.sources.identifiers = candidate.provider;
    }
  };
  apply("title", candidate.title);
  apply("subtitle", candidate.subtitle);
  apply("authors", candidate.authors?.length ? candidate.authors : undefined);
  apply("language", candidate.language);
  apply("publisher", candidate.publisher);
  apply("publishedDate", candidate.publishedDate);
  apply("isbn", candidate.isbn);
  apply("description", candidate.description);
  apply("tags", candidate.tags?.length ? candidate.tags : undefined);
  return { draft, protectedFields };
}

function candidateProtectedFields(draft: BookMetadataDraft, candidate: MetadataCandidate): CandidateFieldKey[] {
  const candidates: readonly (readonly [CandidateFieldKey, unknown])[] = [
    ["title", candidate.title], ["subtitle", candidate.subtitle], ["authors", candidate.authors?.length ? candidate.authors : undefined],
    ["language", candidate.language], ["publisher", candidate.publisher], ["publishedDate", candidate.publishedDate],
    ["isbn", candidate.isbn], ["description", candidate.description], ["tags", candidate.tags?.length ? candidate.tags : undefined],
  ];
  return candidates
    .filter(([key, value]) => {
      if (value === undefined) return false;
      return key === "isbn"
        ? draft.sources.isbn === "MANUAL" || draft.sources.identifiers === "MANUAL"
        : draft.sources[key] === "MANUAL";
    })
    .map(([key]) => key);
}

function draftIdentifiers(draft: BookMetadataDraft): BookIdentifier[] {
  if (draft.identifiers?.length) {
    return draft.identifiers.map((entry) => ({ type: entry.type, value: entry.value }));
  }
  const isbn = draft.isbn?.trim();
  return isbn ? [{ type: "ISBN", value: isbn }] : [];
}

function buildAutosaveDraft(draft: BookMetadataDraft): BookMetadataDraft {
  if (draft.identifiers === undefined) return draft;
  const normalized = normalizeIdentifiers(draft.identifiers);
  const firstIsbn = normalized.find((entry) => entry.type.toUpperCase() === "ISBN")?.value || undefined;
  return {
    ...draft,
    identifiers: normalized,
    isbn: firstIsbn,
  };
}

function patchLocal(items: LocalUpload[], id: string, patch: Partial<LocalUpload>) { return items.map((item) => item.id === id ? { ...item, ...patch } : item); }
function isWritable(root: LibraryRoot) { return root.status === "ONLINE" && root.canWrite && root.canStage; }
function split(value: string) { return value.split(/[，,;；]/).map((item) => item.trim()).filter(Boolean); }
function metadataResponseError(upload: BookUpload): ResultMessageState {
  if (upload.errorDetail?.trim()) return { kind: "raw", message: upload.errorDetail };
  if (upload.errorCode === "ENRICHMENT_FAILED" || upload.errorCode === "AI_MATCH_FAILED") return { kind: "unavailable" };
  return upload.errorCode ? { kind: "code", code: upload.errorCode } : null;
}
function formatBytes(value: number | null | undefined, locale: AppLocale) {
  if (value == null) return translate(locale, "metadata.upload.unknownBytes");
  const options = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;
  if (value >= 1_000_000_000) return `${formatNumber(value / 1_000_000_000, locale, options)} GB`;
  if (value >= 1_000_000) return `${formatNumber(value / 1_000_000, locale, options)} MB`;
  return `${formatNumber(Math.max(1, Math.round(value / 1000)), locale)} KB`;
}
function localError(reason: unknown): LocalUploadError {
  return reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "operationFailed" };
}
