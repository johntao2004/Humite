// 独立文章/专区阅读的笔记界面通过传入状态操作，不写普通书库批注。
// Notes UI for independent article/vault reading updates supplied state rather than normal catalog annotations.
import { randomId } from "../../utils/random-id";
import { useState } from "react";
import {
  _AntButton as Button,
  _AntCard as Card,
  Input,
  Tag,
} from "../../ui/antd";
import { useI18n } from "../../i18n/I18nContext";
import { type ReadingState, type Entry } from "./api";
export function IndependentNotes({
  state,
  selection,
  change,
  onJump,
}: {
  state: ReadingState;
  selection: { quote: string; locator: string } | null;
  change: (fn: (s: ReadingState) => ReadingState) => void;
  onJump: (locator: string) => void;
}) {
  const { t } = useI18n();
  const [note, setNote] = useState("");
  const add = (type: Entry["type"]) => {
    const entry: Entry = {
      id: randomId(),
      type,
      quote: selection?.quote ?? "",
      note,
      locator: selection?.locator ?? state.locator,
      createdAt: new Date().toISOString(),
    };
    change((s) => ({ ...s, annotations: [...s.annotations, entry] }));
    setNote("");
  };
  return (
    <Card title={t("content.independentNotes.title")}>
      <div className="bk-content-stack">
        <p>
          {t("content.independentNotes.summary", {
            minutes: Math.floor(state.seconds / 60),
            seconds: Math.floor(state.seconds % 60),
            percent: Math.round(state.progress * 100),
          })}
        </p>
        {selection?.quote && <blockquote>{selection.quote}</blockquote>}
        <Input.TextArea
          aria-label={t("content.independentNotes.textareaAriaLabel")}
          placeholder={t("content.independentNotes.textareaPlaceholder")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="bk-content-tools">
          <Button disabled={!selection?.quote} onClick={() => add("HIGHLIGHT")}>
            {t("content.independentNotes.highlightSelection")}
          </Button>
          <Button disabled={!note.trim()} onClick={() => add("NOTE")}>
            {t("content.independentNotes.saveNote")}
          </Button>
          <Button onClick={() => add("BOOKMARK")}>{t("content.independentNotes.addBookmark")}</Button>
        </div>
        {state.annotations.map((entry) => (
          <Card size="small" key={entry.id}>
            <Tag>
              {entry.type === "NOTE"
                ? t("content.independentNotes.types.note")
                : entry.type === "BOOKMARK"
                  ? t("content.independentNotes.types.bookmark")
                  : t("content.independentNotes.types.highlight")}
            </Tag>
            <p className="bk-content-note">{entry.quote}</p>
            <p className="bk-content-note">{entry.note}</p>
            <div className="bk-content-tools">
              <Button size="small" onClick={() => onJump(entry.locator)}>
                {t("content.independentNotes.returnToText")}
              </Button>
              <Button
                size="small"
                danger
                onClick={() =>
                  change((s) => ({
                    ...s,
                    annotations: s.annotations.filter((x) => x.id !== entry.id),
                  }))
                }
              >
                {t("content.independentNotes.delete")}
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </Card>
  );
}
