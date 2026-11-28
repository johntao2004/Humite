import { useEffect, useRef, useState } from "react";
import { selectableKnowledgePoints } from "../domain/knowledge";
import type { BookKnowledgeDraft } from "../domain/types";
import { api, request } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { usePermissions } from "../auth/permissions";
import { languageOption } from "../domain/languages";
import { themaLabel } from "../domain/thema";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Checkbox } from "../ui/forms";
import { Dialog, DialogContent, DialogTitle } from "../ui/overlays";
import { AiResultActions } from "../features/ai/AiResultActions";
import { useAiAvailability } from "../features/ai/useAiAvailability";
import { Stack, Typography } from "../ui/primitives";

export interface ContentMetadataSource { type: "BOOK" | "UPLOAD"; id: string }
interface Evidence { locator: string; quote: string }
interface ClassificationResult {
  subjects: { code: string; reason: string; evidence: Evidence[] }[];
  tags: string[];
  included: number;
  total: number;
  coverage: string;
  evidence?: Evidence[];
}
interface Props {
  source?: ContentMetadataSource;
  mode: "subjects" | "tags" | "knowledge" | "languages" | "series";
  knowledgeDraft?: BookKnowledgeDraft;
  onApplyKnowledge?: (next: BookKnowledgeDraft) => void;
  value: string[];
  onApply: (next: string[]) => void;
  disabled?: boolean;
  actionLabel?: string;
}

const CANONICAL_ISO_LANGUAGE_TAG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;
type SuggestionErrorState =
  | { kind: "key"; key: "analyzeFailed" | "selectionChanged" | "saveTermsFailed" }
  | { kind: "raw"; message: string }
  | null;

/** These actions send a file identity, never bibliographic text or a title-search query. */
export function BookContentSuggestionButton(props: Props) {
  const { t, messages } = useI18n();
  const { user } = useAuth();
  const { can, canVisit } = usePermissions();
  const mayConfigure = can("settings.ai.edit") && Boolean(canVisit?.("/settings", "#services/ai"));
  const { requireAiAvailable, presentAiUnavailableError, dialog } = useAiAvailability(mayConfigure);
  const [openedSource, setOpenedSource] = useState<string | null>(null);
  const key = user && props.source ? `${user.id}:${props.source.type}:${props.source.id}:${props.mode}` : "";
  useEffect(() => { setOpenedSource(null); }, [key]);
  const modeLabel = messages.ai.suggestions.modeLabels[props.mode];
  return <>
    <Button type="button" aria-label={props.actionLabel ?? modeLabel}
      title={props.source ? (props.actionLabel ?? modeLabel) : t("ai.suggestions.noSourceTitle")}
      disabled={props.disabled || !props.source?.id || !user} onClick={() => void requireAiAvailable(() => setOpenedSource(key))}>AI</Button>
    {key && openedSource === key && props.source && <ContentSuggestionSession key={key} {...props} source={props.source} onClose={() => setOpenedSource(null)} onConfigurationError={presentAiUnavailableError} />}
    {dialog}
  </>;
}

function ContentSuggestionSession({ source, mode, value, onApply, knowledgeDraft, onApplyKnowledge, disabled, onClose, onConfigurationError }: Props & { source: ContentMetadataSource; onClose: () => void; onConfigurationError: (error: unknown) => boolean }) {
  const { t, locale, messages } = useI18n();
  const [busy, setBusy] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const live = useRef(true);
  const [errorState, setErrorState] = useState<SuggestionErrorState>(null);
  const [result, setResult] = useState<{ candidates: string[]; knowledgeDraft?: BookKnowledgeDraft; labels?: Record<string, string>; base: string }>();
  const [selected, setSelected] = useState<string[]>([]);
  const pending = useRef<AbortController | null>(null);
  const limit = mode === "subjects" ? 4 : mode === "knowledge" ? 10 : mode === "series" ? 1 : 50;
  const currentBase = JSON.stringify(mode === "knowledge" ? { knowledgeDraft, value } : value);
  const available = mode === "series" ? 1 : Math.max(0, limit - new Set(mode === "knowledge" ? (knowledgeDraft?.points ?? []).map(point => point.name) : value).size);
  const currentBaseRef = useRef(currentBase); currentBaseRef.current = currentBase;
  const changed = result !== undefined && result.base !== currentBase;
  const candidates = result?.candidates ?? [];
  const generate = async () => {
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    const base = currentBase;
    setBusy(true); setErrorState(null); setResult(undefined); setSelected([]);
    try {
      const options = {
        method: "POST", signal: controller.signal,
        body: JSON.stringify({ source: source.type, id: source.id, consent: true }),
      };
      let suggestions: string[];
      let labels: Record<string, string> | undefined;
      let generatedKnowledge: BookKnowledgeDraft | undefined;
      if (mode === "knowledge") {
        generatedKnowledge = await request<BookKnowledgeDraft>("/ai/book-knowledge", options, { timeoutMs: 180000 });
        generatedKnowledge = { ...generatedKnowledge, points: selectableKnowledgePoints(generatedKnowledge.points).slice(0, 10) };
        suggestions = generatedKnowledge.points.map(point => point.name);
      } else if (mode === "languages" || mode === "series") {
        const data = await request<{ items: { value: string; label: string }[] }>("/ai/metadata-terms", {
          ...options, body: JSON.stringify({ source: source.type, id: source.id, consent: true, kind: mode === "languages" ? "LANGUAGE" : "SERIES" }),
        }, { timeoutMs: 180000 });
        suggestions = data.items.map(item => item.value);
        labels = Object.fromEntries(data.items.map(item => [item.value, item.label]));
      } else {
        const data = await request<ClassificationResult>("/ai/book-classification", options, { timeoutMs: 180000 });
        suggestions = mode === "subjects" ? data.subjects.map(item => item.code) : data.tags;
      }
      if (!controller.signal.aborted) {
        const candidates = [...new Set(suggestions)].slice(0, mode === "knowledge" ? 10 : mode === "subjects" ? 4 : 5);
        setResult({ candidates, knowledgeDraft: generatedKnowledge, labels, base });
        setSelected(candidates.filter(item => mode === "series" || !value.includes(item)).slice(0, available));
      }
    } catch (failure) {
      if (!controller.signal.aborted && !onConfigurationError(failure)) {
        setErrorState(failure instanceof Error && failure.message ? { kind: "raw", message: failure.message } : { kind: "key", key: "analyzeFailed" });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const generateRef = useRef(generate);
  generateRef.current = generate;
  useEffect(() => {
    live.current = true;
    const timer = window.setTimeout(() => { void generateRef.current(); }, 0);
    return () => { live.current = false; window.clearTimeout(timer); pending.current?.abort(); };
  }, []);
  const error = !errorState ? "" : errorState.kind === "raw" ? errorState.message : t(`ai.suggestions.${errorState.key}`);
  const title = messages.ai.suggestions.dialogTitles[mode];
  const candidateLabel = (item: string) => {
    if (mode === "subjects") return themaLabel(item, locale);
    if (mode === "languages") {
      if (CANONICAL_ISO_LANGUAGE_TAG.test(item) && !/^x-/i.test(item)) {
        const resolved = languageOption(item, undefined, locale);
        if (resolved.label !== t("domain.languageUnknown")) return resolved.label;
      }
      return result?.labels?.[item] ?? languageOption(item, undefined, locale).label;
    }
    return result?.labels?.[item] ?? item;
  };
  const limitMessage = mode === "subjects"
    ? t("ai.suggestions.limitReachedSubjects")
    : mode === "knowledge"
      ? t("ai.suggestions.limitReachedKnowledge")
      : t("ai.suggestions.limitReachedDefault");
  return <Dialog open fullWidth maxWidth="sm" onClose={adopting ? undefined : onClose}>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent><Stack spacing={2}>
      {adopting && <Typography role="status">{t("ai.suggestions.savingSharedTerms")}</Typography>}
      {busy && <Typography role="status">{t("ai.suggestions.analyzingSource")}</Typography>}
      {error && <Alert severity="error">{error}</Alert>}
      {result && <>
        {candidates.length === 0 && <Typography role="status">{t("ai.suggestions.insufficientSource")}</Typography>}
        {candidates.map(item => {
          const existing = mode !== "series" && value.includes(item);
          const checked = existing || selected.includes(item);
          return <Checkbox key={item} checked={checked} disabled={adopting || disabled || changed || existing || (!checked && selected.length >= available)}
              onChange={event => setSelected(current => event.target.checked ? [...new Set([...current, item])] : current.filter(entry => entry !== item))}>
              {candidateLabel(item)}{existing ? t("ai.suggestions.selectedSuffix") : ""}
            </Checkbox>;
        })}
        {available === 0 && <Alert severity="info">{limitMessage}</Alert>}
        {changed && <Alert severity="warning">{t("ai.suggestions.selectionChanged")}</Alert>}
      </>}
    </Stack></DialogContent>
    <AiResultActions regenerateLabel={busy ? t("ai.resultActions.generating") : result ? t("ai.resultActions.regenerate") : t("ai.resultActions.retry")}
      regenerateDisabled={adopting || busy || disabled} onRegenerate={() => void generate()} applyLabel={t("ai.resultActions.confirmSelection")}
      applyDisabled={adopting || busy || disabled || changed || selected.length === 0 || !result}
      onApply={() => { void (async () => {
        if (!result || changed || disabled || busy || adopting) return;
        setAdopting(true); setErrorState(null);
        try {
          let adopted = selected;
          if (mode !== "subjects") {
            const kind = mode === "languages" ? "LANGUAGE" : mode === "series" ? "SERIES" : mode === "knowledge" ? "KNOWLEDGE" : "TAG";
            const saved = await api.ensureMetadataTerms(kind, selected.map(value => ({ value, label: result.labels?.[value] ?? value })));
            if (mode !== "knowledge" && saved.items.length === selected.length) adopted = saved.items.map(term => term.value);
          }
          if (!live.current) return;
          if (currentBaseRef.current !== result.base) { setErrorState({ kind: "key", key: "selectionChanged" }); return; }
          if (mode === "knowledge" && result.knowledgeDraft && onApplyKnowledge) {
            const points = selectableKnowledgePoints(knowledgeDraft?.points ?? []);
            for (const point of result.knowledgeDraft.points) {
              if (selected.includes(point.name) && !points.some(existing => existing.name === point.name)) points.push(point);
            }
            onApplyKnowledge({ ...result.knowledgeDraft, points });
          } else onApply(mode === "series" ? adopted.slice(0, 1) : [...new Set([...value, ...adopted])]);
          onClose();
        } catch (failure) {
          if (live.current) {
            setErrorState(failure instanceof Error && failure.message ? { kind: "raw", message: failure.message } : { kind: "key", key: "saveTermsFailed" });
          }
        }
        finally { if (live.current) setAdopting(false); }
      })(); }} />
  </Dialog>;
}
