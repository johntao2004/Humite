import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api, request } from "../api/client";
import { HumiteThemeProvider } from "../theme/HumiteThemeProvider";
import { MetadataEditorForm, type MetadataEditorValues } from "./MetadataEditorForm";

vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: "metadata-editor" } }) }));
vi.mock("../auth/permissions", () => ({ usePermissions: () => ({ can: () => false, canVisit: () => false }) }));
vi.mock("../api/client", () => ({ request: vi.fn(), api: { listMetadataTerms: vi.fn().mockResolvedValue({ items: [] }), getAiServiceAvailability: vi.fn() } }));

it("adopts AI description only into description and omits removed authorBiography and tableOfContents from draft", async () => {
  const onChange = vi.fn();
  const value: MetadataEditorValues = {
    title: "书名",
    subtitle: "",
    authors: "作者甲",
    translators: "",
    language: "zh",
    publisher: "",
    publishedDate: "",
    identifiers: [],
    rating: 0,
    series: "",
    seriesIndex: "",
    tags: "现有标签",
    description: "现有简介",
  };
  vi.mocked(api.getAiServiceAvailability).mockResolvedValue({ enabled: true, hasConfiguredProvider: true, hasEnabledProvider: true });
  vi.mocked(request).mockReset().mockResolvedValue({
    text: "整理后的简介\n\n推荐理由",
    evidence: [],
    provider: "provider",
    model: "model",
    sourceTitle: "草稿",
    included: 1,
    total: 1,
    coverage: "草稿",
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <HumiteThemeProvider>
        <MetadataEditorForm value={value} onChange={onChange} coverAlt="封面" coverActions={null} aiEnabled />
      </HumiteThemeProvider>
    </QueryClientProvider>,
  );

  const descriptionEditor = screen.getByRole("textbox", { name: "简介" });
  expect(descriptionEditor).toHaveValue("现有简介");
  expect(screen.queryByRole("button", { name: "AI 生成作者介绍" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "作者介绍" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "作者简介" })).not.toBeInTheDocument();

  const button = screen.getByRole("button", { name: "AI 生成简介" });
  expect(button).toHaveTextContent(/^AI$/);
  fireEvent.click(button);
  expect(await screen.findByRole("dialog", { name: "AI 简介建议" })).toBeInTheDocument();
  expect(await screen.findByLabelText("AI 生成结果")).toHaveTextContent("整理后的简介");
  expect(onChange).not.toHaveBeenCalled();

  const payload = JSON.parse(vi.mocked(request).mock.calls[0]![1]!.body as string);
  expect(payload.action).toBe("DESCRIPTION");
  const sentDraft = JSON.parse(payload.draft);
  expect(sentDraft).toEqual({ title: "书名", authors: "作者甲", description: "现有简介", tags: "现有标签" });
  expect(sentDraft).not.toHaveProperty("authorBiography");
  expect(sentDraft).not.toHaveProperty("tableOfContents");

  fireEvent.click(screen.getByRole("button", { name: "采用建议" }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith("description", "整理后的简介\n\n推荐理由");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});
