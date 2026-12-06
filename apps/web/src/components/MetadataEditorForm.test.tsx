import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { api } from "../api/client";
import { vi } from "vitest";
import type { BookKnowledgeDraft } from "../domain/types";
import { TestProviders } from "../test/TestProviders";
import { MetadataEditorForm, type MetadataEditorValues } from "./MetadataEditorForm";
import { ThemaSubjectField } from "./ThemaSubjectField";

vi.mock("./BookContentSuggestionButton", () => ({
  BookContentSuggestionButton: (props: {
    source?: { type: "BOOK" | "UPLOAD"; id: string };
    mode: "subjects" | "tags" | "knowledge" | "languages" | "series";
    knowledgeDraft?: BookKnowledgeDraft;
    value: string[];
    onApply: (next: string[]) => void;
    onApplyKnowledge?: (next: BookKnowledgeDraft) => void;
    disabled?: boolean;
    actionLabel?: string;
  }) => (
    <button
      type="button"
      aria-label={props.actionLabel ?? props.mode}
      disabled={props.disabled}
      data-mode={props.mode}
      data-source-type={props.source?.type}
      data-source-id={props.source?.id}
      data-value={props.value.join("|")}
      onClick={() => (
        props.mode === "knowledge"
          ? props.onApplyKnowledge?.({
            points: [{ name: "纸本文献保护", quote: "原文依据。", locator: "page:3" }],
            fingerprint: "sha256:source",
            sampledSections: 4,
            totalSections: 9,
          })
          : props.onApply(props.mode === "tags" ? ["AI 建议标签"] : [...props.value, "新增标签"])
      )}
    >
      AI
    </button>
  ),
}));

const value: MetadataEditorValues = {
  title: "原书名",
  subtitle: "副标题",
  authors: "作者甲",
  translators: "译者甲",
  language: "中文",
  publisher: "出版社",
  publishedDate: "2026-01",
  identifiers: [{ type: "ISBN", value: "9780000000000" }],
  rating: 4,
  series: "测试丛书",
  seriesIndex: "2",
  tags: "文学",
  description: "第一段简介正文。\n\n第二段内容说明。",
  publiclyVisible: true,
};

describe("MetadataEditorForm", () => {
  beforeEach(() => {
    vi.spyOn(api, "listMetadataTerms").mockResolvedValue({ items: [] });
    vi.spyOn(api, "ensureMetadataTerms").mockImplementation(async (kind, items) => ({
      items: items.map((item) => ({ ...item, kind, id: item.value })),
    }));
  });
  afterEach(() => vi.restoreAllMocks());

  it("renders exact field names, resizable plain-text description textarea, multi-entry 书号, 5-star 评分, and omits 作者简介/目录", async () => {
    const onChange = vi.fn();
    const extraFields = vi.fn(() => <div>学科分类控件</div>);
    render(
      <TestProviders>
        <MetadataEditorForm
          value={value}
          onChange={onChange}
          coverAlt="书籍封面"
          coverUrl="/shared-cover.jpg"
          coverActions={<button type="button">更换封面</button>}
          coverDetails={<span>EPUB</span>}
          actions={<button type="button">保存元信息</button>}
          extraFields={extraFields}
          aiEnabled={false}
        />
      </TestProviders>,
    );

    const heroTitle = screen.getByRole("textbox", { name: "书名" });
    expect(heroTitle).toHaveValue("原书名");
    expect(heroTitle.tagName).toBe("TEXTAREA");
    expect(screen.getByRole("textbox", { name: "副标题" })).toHaveValue("副标题");
    const authors = screen.getByRole("textbox", { name: "作者" });
    expect(authors).toHaveValue("作者甲");
    const cover = screen.getByRole("img", { name: "书籍封面" });
    expect(Boolean(cover.compareDocumentPosition(heroTitle) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.getByText("EPUB")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "保存元信息" });
    expect(screen.getAllByRole("button", { name: "保存元信息" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "更换封面" })).toBeInTheDocument();

    const bibliography = screen.getByRole("region", { name: "书目资料" });
    expect(Boolean(authors.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    for (const name of ["译者", "出版社", "出版日期"]) {
      expect(within(bibliography).getByRole("textbox", { name })).toBeInTheDocument();
    }
    expect(within(bibliography).getByRole("combobox", { name: "丛书" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("combobox", { name: "标签" })).toBeInTheDocument();
    expect(within(bibliography).getByText("文学")).toBeInTheDocument();
    expect(within(bibliography).getByRole("combobox", { name: "语言" })).toBeInTheDocument();
    expect(within(bibliography).getByText("中文")).toBeInTheDocument();
    expect(within(bibliography).getByRole("spinbutton", { name: "丛书/系列编号" })).toHaveValue(2);
    expect(within(bibliography).getByText("学科分类控件")).toBeInTheDocument();
    expect(within(bibliography).getByRole("group", { name: "书号" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("textbox", { name: "类型" })).toHaveValue("ISBN");
    expect(within(bibliography).getByRole("textbox", { name: "编号" })).toHaveValue("9780000000000");
    expect(within(bibliography).getByRole("button", { name: "添加书号" })).toBeInTheDocument();
    expect(within(bibliography).getByRole("button", { name: "移除书号" })).toBeInTheDocument();
    expect(within(bibliography).getByText("评分")).toBeInTheDocument();
    expect(within(bibliography).getAllByRole("radio")).toHaveLength(5);
    expect(within(bibliography).getAllByRole("radio")[3]).toHaveAttribute("aria-checked", "true");
    // Default showPubliclyVisible is false for saved-book editing.
    expect(within(bibliography).queryByRole("switch", { name: "公开展示" })).not.toBeInTheDocument();
    expect(within(bibliography).queryByRole("textbox", { name: "书名" })).not.toBeInTheDocument();

    const descriptionEditor = screen.getByRole("textbox", { name: "简介" });
    expect(descriptionEditor.tagName).toBe("TEXTAREA");
    expect(descriptionEditor).toHaveValue("第一段简介正文。\n\n第二段内容说明。");
    expect(getComputedStyle(descriptionEditor).resize).toBe("vertical");
    expect(screen.getByRole("region", { name: "简介" })).toBeInTheDocument();
    expect(Boolean(descriptionEditor.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.getByRole("region", { name: "知识条目" })).toBeInTheDocument();
    for (const heading of ["书目资料", "知识条目", "简介"]) {
      expect(screen.getByRole("heading", { level: 3, name: heading })).toBeInTheDocument();
    }
    // Deprecated fields and writeback controls must not appear.
    for (const deprecated of ["作者简介", "作者介绍", "目录"]) {
      expect(screen.queryByRole("heading", { name: deprecated })).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: deprecated })).not.toBeInTheDocument();
      expect(screen.queryByLabelText(deprecated)).not.toBeInTheDocument();
    }
    expect(extraFields).toHaveBeenCalledWith(null);

    const changedFields: [string, keyof MetadataEditorValues, string][] = [
      ["书名", "title", "新书名"],
      ["副标题", "subtitle", "新副标题"],
      ["作者", "authors", "新作者"],
      ["译者", "translators", "新译者"],
      ["出版社", "publisher", "新出版社"],
      ["丛书", "series", "新丛书"],
    ];
    for (const [name, key, nextValue] of changedFields) {
      fireEvent.change(screen.getByRole(name === "丛书" ? "combobox" : "textbox", { name }), { target: { value: nextValue } });
      if (name === "丛书") {
        fireEvent.blur(screen.getByRole("combobox", { name }));
        await waitFor(() => expect(onChange).toHaveBeenCalledWith(key, nextValue));
      } else {
        expect(onChange).toHaveBeenCalledWith(key, nextValue);
      }
    }
    fireEvent.change(screen.getByRole("spinbutton", { name: "丛书/系列编号" }), { target: { value: "3" } });
    expect(onChange).toHaveBeenCalledWith("seriesIndex", "3");

    // 5-star rating update
    fireEvent.click(within(bibliography).getAllByRole("radio")[4]!);
    expect(onChange).toHaveBeenCalledWith("rating", 5);

    // Multi-entry identifiers add
    fireEvent.click(within(bibliography).getByRole("button", { name: "添加书号" }));
    expect(onChange).toHaveBeenCalledWith("identifiers", [
      { type: "ISBN", value: "9780000000000" },
      { type: "", value: "" },
    ]);

    fireEvent.change(descriptionEditor, { target: { value: "补充说明" } });
    expect(onChange).toHaveBeenCalledWith("description", "补充说明");
  });

  it("shows 公开展示 switch only when showPubliclyVisible is enabled", () => {
    const onChange = vi.fn();
    render(
      <TestProviders>
        <MetadataEditorForm value={value} onChange={onChange} coverAlt="封面" coverActions={null} showPubliclyVisible />
      </TestProviders>,
    );
    const toggle = screen.getByRole("switch", { name: "公开展示" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith("publiclyVisible", false);
  });

  it("sends tag suggestions the real file identity and preserves the existing delimiter when applying", () => {
    const onChange = vi.fn();
    const tagValue = { ...value, tags: "古籍,馆藏" };
    render(
      <TestProviders>
        <MetadataEditorForm
          value={tagValue}
          onChange={onChange}
          coverAlt="封面"
          coverActions={null}
          aiEnabled
          aiContentSource={{ type: "BOOK", id: "book-7" }}
        />
      </TestProviders>,
    );

    const button = screen.getByRole("button", { name: "AI 生成标签" });
    expect(button).toHaveTextContent(/^AI$/);
    expect(button).toHaveAttribute("data-mode", "tags");
    expect(button).toHaveAttribute("data-source-type", "BOOK");
    expect(button).toHaveAttribute("data-source-id", "book-7");
    expect(button).toHaveAttribute("data-value", "古籍|馆藏");
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledWith("tags", "AI 建议标签");
  });

  it("disables tag analysis when no real content source is available", () => {
    render(<TestProviders><MetadataEditorForm value={value} onChange={vi.fn()} coverAlt="封面" coverActions={null} aiEnabled /></TestProviders>);
    expect(screen.getByRole("button", { name: "AI 生成标签" })).toBeDisabled();
  });

  it("shows saved knowledge entries beside their AI action and updates only after adoption", () => {
    const existing: BookKnowledgeDraft = {
      points: [{ name: "已有知识条目", quote: "原有证据。", locator: "page:1" }],
      fingerprint: "sha256:old",
      sampledSections: 1,
      totalSections: 2,
    };
    const adopted: BookKnowledgeDraft = {
      points: [{ name: "纸本文献保护", quote: "原文依据。", locator: "page:3" }],
      fingerprint: "sha256:source",
      sampledSections: 4,
      totalSections: 9,
    };
    const onKnowledgeChange = vi.fn();
    render(
      <TestProviders>
        <MetadataEditorForm
          value={value}
          onChange={vi.fn()}
          coverAlt="封面"
          coverActions={null}
          knowledgeDraft={existing}
          onKnowledgeChange={onKnowledgeChange}
          aiEnabled
          aiContentSource={{ type: "BOOK", id: "book-7" }}
        />
      </TestProviders>,
    );

    expect(screen.getByRole("combobox", { name: "知识条目" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AI 识别知识条目" })).toHaveAttribute("data-mode", "knowledge");
    expect(screen.getByText("已有知识条目")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "知识条目" })).not.toBeInTheDocument();
    expect(onKnowledgeChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "AI 识别知识条目" }));
    expect(onKnowledgeChange).toHaveBeenCalledExactlyOnceWith(adopted);
  });

  it("groups tags with classification and omits authorBiography/tableOfContents", async () => {
    render(
      <TestProviders>
        <MetadataEditorForm
          value={value}
          onChange={vi.fn()}
          coverAlt="封面"
          coverActions={null}
          extraFields={() => <ThemaSubjectField value={[]} onChange={vi.fn()} />}
        />
      </TestProviders>,
    );
    expect(screen.getByRole("textbox", { name: "简介" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "作者介绍" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "作者简介" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "目录" })).not.toBeInTheDocument();
    const tags = screen.getByRole("combobox", { name: "标签" });
    const classification = screen.getByRole("combobox", { name: "学科分类" });
    expect(tags.compareDocumentPosition(classification) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const identifiers = screen.getByRole("group", { name: "书号" });
    expect(screen.getByRole("textbox", { name: "出版日期" }).compareDocumentPosition(identifiers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(identifiers.compareDocumentPosition(screen.getByRole("combobox", { name: "语言" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("matches book-detail body typography and single-column bibliography grid without display-font override", () => {
    const { container } = render(
      <TestProviders>
        <MetadataEditorForm
          value={value}
          onChange={vi.fn()}
          coverAlt="封面"
          coverActions={null}
          extraFields={() => <ThemaSubjectField value={[]} onChange={vi.fn()} />}
        />
      </TestProviders>,
    );

    expect(container.querySelector(".bk-metadata-editor-form")).toBeInTheDocument();
    expect(container.querySelector(".bk-display-typography")).toBeNull();

    const bibliography = screen.getByRole("region", { name: "书目资料" });
    const grid = within(bibliography).getByRole("textbox", { name: "译者" }).closest(".bk-box") as HTMLElement | null;
    expect(grid).not.toBeNull();
    expect(getComputedStyle(grid!).display).toBe("grid");
    expect(getComputedStyle(grid!).gridTemplateColumns).toBe("minmax(0, 1fr)");
    const gridClass = Array.from(grid!.classList).find((name) => name.startsWith("bk-sx-"));
    expect(gridClass).toBeDefined();
    const styles = Array.from(document.head.querySelectorAll("style[data-humite-sx]"))
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(styles).not.toContain(`@media (min-width: 768px){.${gridClass}{grid-template-columns:`);
    expect(styles).not.toContain("repeat(auto-fill, minmax(min(100%, 240px), 1fr))");

    for (const control of [
      within(bibliography).getByRole("textbox", { name: "译者" }),
      within(bibliography).getByRole("textbox", { name: "出版社" }),
      within(bibliography).getByRole("textbox", { name: "出版日期" }),
      within(bibliography).getByRole("combobox", { name: "语言" }),
      within(bibliography).getByRole("combobox", { name: "丛书" }),
      within(bibliography).getByRole("spinbutton", { name: "丛书/系列编号" }),
      within(bibliography).getByRole("combobox", { name: "标签" }),
      within(bibliography).getByRole("combobox", { name: "学科分类" }),
      within(bibliography).getByRole("group", { name: "书号" }),
    ]) {
      expect(grid).toContainElement(control);
    }

    expect(screen.getByRole("region", { name: "知识条目" })).toContainElement(screen.getByRole("combobox", { name: "知识条目" }));
  });
});
