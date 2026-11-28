import { BookCover } from "./BookCover";
import { CheckCircleOutlined } from "@/ui/icons";
import { ErrorOutlined } from "@/ui/icons";
import { WarningAmberRounded } from "@/ui/icons";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Chip } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { Dialog } from "@/ui/overlays";
import { DialogActions } from "@/ui/overlays";
import { DialogContent } from "@/ui/overlays";
import { DialogTitle } from "@/ui/overlays";
import { Divider } from "@/ui/feedback";
import { Stack } from "@/ui/primitives";
import { TextField } from "@/ui/forms";
import { Typography } from "@/ui/primitives";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api, ApiRequestError } from "../api/client";
import type { Book, FileOperation, FileOperationPreview, FileOperationType } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

type FileOpErrorKey = "trashPreviewFailed" | "renamePreviewFailed" | "previewFailed" | "renameExpired" | "executeFailed";
type FileOpErrorState = { kind: "key"; key: FileOpErrorKey } | { kind: "raw"; message: string } | null;

interface FileOperationDialogProps {
  book: Book | null;
  type: FileOperationType | null;
  onClose: () => void;
  onCompleted: (operation: FileOperation) => void;
}

export function FileOperationDialog({ book, type: requestedType, onClose, onCompleted }: FileOperationDialogProps) {
  const { t, messages } = useI18n();
  const type = requestedType === "MOVE" ? null : requestedType;
  const [targetPath, setTargetPath] = useState("");
  const [preview, setPreview] = useState<FileOperationPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [errorState, setErrorState] = useState<FileOpErrorState>(null);

  const revision = useRef(0);
  const attemptedRename = useRef<FileOperationPreview | null>(null);
  const renameName = targetPath.trim();
  const extension = book ? `.${book.format.toLowerCase()}` : "";
  const renameStem = extension && renameName.toLowerCase().endsWith(extension) ? renameName.slice(0, -extension.length) : renameName;
  const sourceStem = book?.relativePath.split("/").at(-1)?.replace(/\.(epub|pdf)$/iu, "");
  const renameInvalid = !renameStem || (/[\\/:*?"<>|]/u.test(renameName) || [...renameName].some(character => character.charCodeAt(0) < 32)) || /^\.+$/u.test(renameStem);
  const renameUnchanged = Boolean(book && renameStem === sourceStem);
  const renameReady = !renameInvalid && !renameUnchanged;
  const previewUnchanged = type === "RENAME" && Boolean(preview?.targetPath && preview.targetPath === preview.sourcePath);

  useEffect(() => {
    let active = true;
    revision.current += 1;
    attemptedRename.current = null;
    setPreview(null);
    setErrorState(null);
    setLoading(false);
    setExecuting(false);
    if (book && type) {
      setTargetPath(type === "RENAME" ? book.title : "");
      if (type === "TRASH") {
        setLoading(true);
        void api.previewFileOperation(book, type).then((result) => {
          if (active) setPreview(result);
        }).catch((reason: unknown) => {
          if (active) setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "trashPreviewFailed" });
        }).finally(() => {
          if (active) setLoading(false);
        });
      }
    }
    return () => { active = false; revision.current += 1; attemptedRename.current = null; };
  }, [book, type]);

  // 名称变化自动检查，丢弃旧名称的异步响应。
  // Automatically check edited names and discard stale responses.
  useEffect(() => {
    if (!book || type !== "RENAME" || !renameReady) return;
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void api.previewFileOperation(book, "RENAME", renameName).then(result => {
        if (active) setPreview(result);
      }).catch((reason: unknown) => {
        if (active) setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "renamePreviewFailed" });
      }).finally(() => { if (active) setLoading(false); });
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [book, type, renameName, renameReady]);

  // 预览描述服务器检查结果，不能代替提交时的指纹与权限校验。
  // Preview describes server checks but cannot replace submission-time fingerprint and permission validation.
  const createPreview = async () => {
    if (!book || !type) return;
    setLoading(true);
    setErrorState(null);
    try {
      setPreview(await api.previewFileOperation(book, type, targetPath || undefined));
    } catch (reason) {
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "previewFailed" });
    } finally {
      setLoading(false);
    }
  };

  const execute = async () => {
    if (!book || !type || (type === "RENAME" && !renameReady)) return;
    if (type !== "RENAME" && !preview) return;
    const requestRevision = revision.current;
    setExecuting(true);
    setErrorState(null);
    try {
      // 请求结果不确定时沿用原预览与幂等键，不能因到期创建第二个任务。
      // Retry uncertain submissions with their original preview and idempotency key.
      const retryingRename = type === "RENAME" && attemptedRename.current !== null;
      let checked = retryingRename ? attemptedRename.current : preview;
      if (type === "RENAME" && !retryingRename && (!checked || !Number.isFinite(Date.parse(checked.expiresAt)) || Date.parse(checked.expiresAt) <= Date.now())) {
        checked = await api.previewFileOperation(book, type, renameName);
        if (requestRevision !== revision.current) return;
        setPreview(checked);
      }
      if (!checked || checked.conflicts.length > 0) return;
      if (type === "RENAME" && !retryingRename && (!Number.isFinite(Date.parse(checked.expiresAt)) || Date.parse(checked.expiresAt) <= Date.now())) {
        setPreview(null);
        setErrorState({ kind: "key", key: "renameExpired" });
        return;
      }
      if (type === "RENAME" && checked.targetPath === checked.sourcePath) {
        return;
      }
      if (type === "RENAME") attemptedRename.current = checked;
      const operation = await api.executeFileOperation(checked);
      if (requestRevision !== revision.current) return;
      if (type === "RENAME" && operation.status !== "SUCCEEDED") {
        attemptedRename.current = null;
        setPreview(null);
        setErrorState(operation.errorDetail ? { kind: "raw", message: operation.errorDetail } : { kind: "key", key: "executeFailed" });
        return;
      }
      onCompleted(operation);
      onClose();
    } catch (reason) {
      if (requestRevision === revision.current) {
        if (type === "RENAME" && reason instanceof ApiRequestError) {
          attemptedRename.current = null;
          setPreview(null);
        }
        setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "executeFailed" });
      }
    } finally {
      if (requestRevision === revision.current) setExecuting(false);
    }
  };

  const labels = messages.metadata.fileOps.labels;
  const actionLabels = messages.metadata.fileOps.actionLabels;
  const progressLabels = messages.metadata.fileOps.progressLabels;
  const error = !errorState ? "" : errorState.kind === "raw" ? errorState.message : t(`metadata.fileOps.errors.${errorState.key}`);

  return (
    <Dialog open={Boolean(book && type)} onClose={executing ? undefined : onClose} fullWidth maxWidth={type === "TRASH" || type === "RENAME" ? "sm" : "md"}>
      <DialogTitle sx={{ pb: 1 }}>
        <Typography variant="h4" component="div">{type ? labels[type] : t("metadata.fileOps.defaultTitle")}</Typography>
        {type !== "RENAME" && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {type === "TRASH"
            ? t("metadata.fileOps.confirmTrashSubtitle")
            : t("metadata.fileOps.previewSubtitle")}
        </Typography>}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ mt: 1 }}>
          <Box sx={{ p: 2.5, border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px`, bgcolor: "background.default" }}>
            <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
              <BookCover src={book?.coverUrl} alt="" sx={{ width: `${tokens.spacing[12]}px` }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h6">{book?.title}</Typography>
                <Typography variant="body2" color="text.secondary" sx={type === "TRASH" || type === "RENAME" ? undefined : { fontFamily: tokens.typography.fontFamily.mono, overflowWrap: "anywhere" }}>
                  {book ? type === "TRASH" || type === "RENAME" ? book.author : `${book.libraryRoot}/${book.relativePath}` : ""}
                </Typography>
              </Box>
            </Stack>
          </Box>

          {type === "RENAME" && (
            <TextField
              label={t("metadata.fileOps.newNameLabel")}
              value={targetPath}
              disabled={executing}
              onChange={(event: ChangeEvent<HTMLInputElement>) => { revision.current += 1; attemptedRename.current = null; setTargetPath(event.target.value); setPreview(null); setLoading(false); setErrorState(null); }}
              error={Boolean(renameName && renameInvalid)}
              helperText={renameName && renameInvalid ? t("metadata.fileOps.newNameInvalidHelper") : t("metadata.fileOps.newNameHelper")}
              fullWidth
            />
          )}

          {type === "TRASH" ? (
            <Stack spacing={2}>
              {(loading || (!preview && !error)) && (
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", color: "text.secondary" }}>
                  <CircularProgress size={18} />
                  <Typography variant="body2">{t("metadata.fileOps.checkingStatus")}</Typography>
                </Stack>
              )}
              {preview && preview.conflicts.length === 0 && (
                <Typography variant="body2" color="text.secondary">{t("metadata.fileOps.trashRetentionNotice")}</Typography>
              )}
              {preview?.conflicts.map((conflict) => <Alert key={`${conflict.code}-${conflict.path}`} severity="error" icon={<ErrorOutlined />}>{conflict.message}</Alert>)}
              {!loading && error && <Button variant="outlined" onClick={createPreview}>{t("common.retry")}</Button>}
            </Stack>
          ) : type === "RENAME" ? (
            <Stack spacing={2}>
              {loading && <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", color: "text.secondary" }}><CircularProgress size={18} /><Typography variant="body2">{t("metadata.fileOps.checkingName")}</Typography></Stack>}
              {preview?.warnings.map(warning => <Alert key={warning} severity="warning">{warning}</Alert>)}
              {!previewUnchanged && preview?.conflicts.map(conflict => <Alert key={`${conflict.code}-${conflict.path}`} severity="error">{conflict.message}</Alert>)}
            </Stack>
          ) : !preview ? (
            <Button variant="outlined" startIcon={loading ? <CircularProgress size={18} /> : undefined} onClick={createPreview} disabled={loading}>
              {loading ? t("metadata.fileOps.previewing") : t("metadata.fileOps.previewButton")}
            </Button>
          ) : (
            <Stack spacing={2}>
              <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}><CheckCircleOutlined color="success" /><Typography sx={{ fontWeight: 600 }}>{t("metadata.fileOps.previewReady")}</Typography></Stack>
                <Chip label={t("metadata.fileOps.previewValid")} size="small" />
              </Stack>
              <Divider />
              <PathRow label={t("metadata.fileOps.sourcePath")} value={preview.sourcePath} />
              {preview.targetPath && <PathRow label={t("metadata.fileOps.targetPath")} value={preview.targetPath} />}
              <PathRow label={t("metadata.fileOps.expectedFingerprint")} value={preview.expectedFingerprint} />
              <PathRow label={t("metadata.fileOps.requiredSpace")} value={preview.requiredBytes ? t("metadata.fileOps.requiredSpaceValue", { mb: (preview.requiredBytes / 1024 / 1024).toFixed(1) }) : t("metadata.fileOps.noExtraSpace")} />
              {preview.warnings.map((warning) => <Alert key={warning} severity="warning" icon={<WarningAmberRounded />}>{warning}</Alert>)}
              {preview.conflicts.map((conflict) => <Alert key={`${conflict.code}-${conflict.path}`} severity="error" icon={<ErrorOutlined />}>{conflict.message}<br />{conflict.path}</Alert>)}
              <Button variant="outlined" onClick={createPreview}>{t("metadata.fileOps.updatePreview")}</Button>
            </Stack>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ p: 3, pt: 1 }}>
        <Button onClick={onClose} color="inherit" disabled={executing}>{t("common.cancel")}</Button>
        <Button
          variant="contained"
          color={type === "TRASH" ? "error" : "primary"}
          startIcon={executing ? <CircularProgress color="inherit" size={18} /> : undefined}
          disabled={executing || loading || (type === "RENAME" ? !renameReady || previewUnchanged || Boolean(preview?.conflicts.length) : !preview || preview.conflicts.length > 0)}
          onClick={execute}
        >
          {executing ? (type ? progressLabels[type] : t("metadata.fileOps.processing")) : type ? actionLabels[type] : t("metadata.fileOps.confirmDefault")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PathRow({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "120px 1fr" }, gap: 1 }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" sx={{ fontFamily: tokens.typography.fontFamily.mono, overflowWrap: "anywhere" }}>{value}</Typography>
    </Box>
  );
}
