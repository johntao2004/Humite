import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { request } from "../../api/client";
import { useAuth } from "../../auth/AuthContext";
import { usePermissions } from "../../auth/permissions";
import { useI18n } from "../../i18n/I18nContext";
import { Button } from "../../ui/buttons";
import { AutoAwesomeOutlined } from "../../ui/icons";
import { _AntAlert } from "../../ui/antd";
import { Select, TextField } from "../../ui/forms";
import { Dialog, DialogContent, DialogTitle } from "../../ui/overlays";
import { AiResultActions } from "./AiResultActions";
import { useAiAvailability } from "./useAiAvailability";
import { Box, MenuItem, Stack, Typography } from "../../ui/primitives";
import { reviewMarkdownToHtml } from "../reviews/markdown";
import "../content/content.css";

export type AiSource = "BOOK" | "ARTICLE" | "COLLECTION" | "NOTE_DRAFT" | "ARTICLE_DRAFT" | "METADATA_DRAFT";
export type AiAction = "SUMMARY" | "OUTLINE" | "QUESTIONS" | "ASK" | "READING_PLAN" | "POLISH" | "TITLES" | "DESCRIPTION" | "TAGS" | "AUTHOR_BIOGRAPHY";
export interface AiResult {
  text: string; evidence: { locator: string; quote: string }[]; provider: string; model: string;
  sourceTitle: string; included: number; total: number; coverage: string;
}
interface Props {
  source: AiSource; id?: string; draft?: string; label?: string; disabled?: boolean;
  actionLabel?: string;
  iconOnly?: boolean;
  directAction?: "DESCRIPTION" | "TAGS" | "AUTHOR_BIOGRAPHY";
  onApply?: (text: string, action: AiAction) => void;
  applyActions?: AiAction[];
}
type AiErrorState = { kind: "raw"; message: string } | { kind: "fallback" } | null;
function Alert({ severity, children }: { severity: "info" | "warning" | "error" | "success"; children: ReactNode }) {
  return <_AntAlert type={severity} description={children} showIcon />;
}
const actions = (source: AiSource): AiAction[] => source === "METADATA_DRAFT" ? ["DESCRIPTION", "TAGS", "AUTHOR_BIOGRAPHY"]
  : source.endsWith("_DRAFT") ? ["POLISH", "OUTLINE", "TITLES", "SUMMARY"]
    : source === "COLLECTION" ? ["READING_PLAN", "SUMMARY", "QUESTIONS", "ASK"] : ["SUMMARY", "OUTLINE", "QUESTIONS", "ASK"];

/** Generation starts only on an explicit click; results require adoption and are never automatically saved. */
export function AiAssistantButton(props: Props) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { can, canVisit } = usePermissions();
  const mayConfigure = can("settings.ai.edit") && Boolean(canVisit?.("/settings", "#services/ai"));
  const { requireAiAvailable, presentAiUnavailableError, dialog } = useAiAvailability(mayConfigure);
  const [open, setOpen] = useState(false);
  if (!user || props.source === "BOOK" || props.source === "ARTICLE" || props.source === "COLLECTION" || props.source === "ARTICLE_DRAFT") return null;
  const textLabel = props.label ?? t("ai.assistantButton");
  const accessibleLabel = props.actionLabel ?? (props.iconOnly ? textLabel : undefined);
  return <>
    <Button
      type="button"
      className={props.iconOnly ? "bk-ai-icon-button" : undefined}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      disabled={props.disabled}
      onClick={() => void requireAiAvailable(() => setOpen(true))}
    >
      {props.iconOnly ? <AutoAwesomeOutlined aria-hidden="true" /> : textLabel}
    </Button>
    {open && <AiAssistantSession key={`${user.id}:${props.source}:${props.id ?? "draft"}`} {...props} onClose={() => setOpen(false)} onConfigurationError={presentAiUnavailableError} />}
    {dialog}
  </>;
}

function AiAssistantSession({ source, id, draft, disabled, directAction, onApply, applyActions = ["POLISH"], onClose, onConfigurationError }: Props & { onClose: () => void; onConfigurationError: (error: unknown) => boolean }) {
  const { t, locale, messages } = useI18n();
  const labels = messages.ai.actionNames;
  const directMode = source === "METADATA_DRAFT" && directAction !== undefined;
  const [action, setAction] = useState<AiAction>(actions(source)[0]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<AiErrorState>(null);
  const [hasGenerated, setHasGenerated] = useState(false);
  const [result, setResult] = useState<{ value: AiResult; draft?: string; action: AiAction }>();
  const resultHtml = useMemo(() => result ? reviewMarkdownToHtml(result.value.text, locale) : "", [locale, result]);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const isDraft = source.endsWith("_DRAFT");
  const invalidDraft = isDraft && (!draft?.trim() || draft.length > 20000);
  const changed = result && result.draft !== draft;
  const generate = async (requestedAction: AiAction = action) => {
    if (disabled || busy || pending.current || invalidDraft || (requestedAction === "ASK" && !question.trim())) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setErrorState(null); setResult(undefined);
    try {
      const value = await request<AiResult>("/ai/assistance", { method: "POST", signal: controller.signal,
        body: JSON.stringify({ source, id, action: requestedAction, question: requestedAction === "ASK" ? question : undefined, draft: isDraft ? draft : undefined, consent: true }) }, { timeoutMs: 150000 });
      if (!controller.signal.aborted) { setResult({ value, draft, action: requestedAction }); setHasGenerated(true); }
    } catch (failure) {
      if (!controller.signal.aborted && !onConfigurationError(failure)) {
        setErrorState(failure instanceof Error && failure.message ? { kind: "raw", message: failure.message } : { kind: "fallback" });
      }
    }
    finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const generateRef = useRef(generate);
  generateRef.current = generate;
  const autoAction = useRef<AiAction | undefined>(directMode ? directAction : undefined);
  useEffect(() => {
    if (!autoAction.current) return;
    // Deferring lets StrictMode's setup/cleanup replay cancel its first timer before any request starts.
    const timer = window.setTimeout(() => { void generateRef.current(autoAction.current!); }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const error = !errorState ? "" : errorState.kind === "raw" ? errorState.message : t("ai.requestFailed");
  return <Dialog open fullWidth maxWidth={isDraft ? "sm" : "md"} onClose={onClose}>
    <DialogTitle>{directMode ? t("ai.directDialogTitle", { action: labels[directAction] }) : isDraft ? t("ai.draftDialogTitle") : t("ai.assistantDialogTitle")}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      {invalidDraft && <Alert severity="warning">{t("ai.draftLengthWarning")}</Alert>}
      {!directMode && <Select label={t("ai.actionSelectLabel")} value={action} disabled={busy} onChange={event => { setAction(event.target.value as AiAction); setResult(undefined); setHasGenerated(false); }}>
        {actions(source).map(value => <MenuItem key={value} value={value}>{labels[value]}</MenuItem>)}
      </Select>}
      {action === "ASK" && <TextField label={t("ai.askLabel")} value={question} disabled={busy} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} onChange={event => { setQuestion(event.target.value); setResult(undefined); }} />}
      {error && <Alert severity="error">{error}</Alert>}
      {busy && <Typography role="status">{t("ai.generating")}</Typography>}
      {result && <Stack spacing={2}>
        <Box component="section" aria-label={t("ai.resultRegionLabel")} className="bk-content-prose bk-markdown-prose bk-article-markdown-preview" dangerouslySetInnerHTML={{ __html: resultHtml }} />
        {changed && <Alert severity="warning">{t("ai.draftChangedWarning")}</Alert>}
      </Stack>}
    </Stack></DialogContent>
    <AiResultActions initialGeneration={!hasGenerated} regenerateLabel={busy ? t("ai.resultActions.generating") : hasGenerated ? t("ai.resultActions.regenerate") : t("ai.resultActions.generate")}
      regenerateDisabled={disabled || busy || invalidDraft || (action === "ASK" && !question.trim())}
      onRegenerate={() => void generate(directMode ? directAction : undefined)}
      applyDisabled={Boolean(changed) || disabled || busy}
      onApply={result && onApply && applyActions.includes(result.action) ? () => { if (!changed && !disabled && !busy) { onApply(result.value.text, result.action); onClose(); } } : undefined} />
  </Dialog>;
}
