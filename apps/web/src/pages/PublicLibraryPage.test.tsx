import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, it, vi } from "vitest";
import { Route, Routes, useLocation } from "react-router-dom";
import { api, ApiRequestError } from "../api/client";
import { TestProviders } from "../test/TestProviders";
import { PublicLibraryPage } from "./PublicLibraryPage";
import { BookDetailPage } from "./BookDetailPage";

const book = { id: "public-1", title: "公开书籍", author: "作者", description: "公开内容简介", format: "PDF" as const, coverUrl: "/cover.jpg", available: true, sortOrder: 1 };
function Location() { const location = useLocation(); return <output data-testid="location">{location.pathname}{location.search}</output>; }
function renderPublic(path = "/library?q=公开&format=PDF") {
  return render(<TestProviders initialPath={path}><Routes>
    <Route path="/library" element={<PublicLibraryPage />} />
    <Route path="/library/books/:bookId" element={<BookDetailPage />} />
    <Route path="/reader/:bookId" element={<div>阅读目标</div>} />
  </Routes><Location /></TestProviders>);
}
beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(api, "listDisplayBooks").mockResolvedValue({ items: [book], revision: 1 });
  vi.spyOn(api, "getDisplayBook").mockResolvedValue(book);
  vi.spyOn(api, "getDisplayBookMetadata").mockResolvedValue({ id: book.id, title: book.title, authors: [book.author], translators: [], description: book.description, tags: [], subjectCodes: [], sources: {} });
  vi.spyOn(api, "getDisplayBookBibliographySource").mockResolvedValue({});
});
afterEach(() => vi.restoreAllMocks());

it.each(["cover", "menu"])("opens public book details from the %s and preserves catalog filters", async entry => {
  const privateBook = vi.spyOn(api, "getBook");
  const metadata = vi.spyOn(api, "getBookMetadata");
  renderPublic();
  const cover = await screen.findByRole("button", { name: "公开书籍封面" });
  if (entry === "cover") fireEvent.click(cover);
  else {
    fireEvent.click(screen.getByRole("button", { name: "公开书籍更多操作" }));
    expect(screen.queryByRole("menuitem", { name: "开始阅读" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("menuitem", { name: "前往详情页" }));
  }
  expect(await screen.findByRole("heading", { name: "公开书籍", level: 2 })).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/library/books/public-1");
  expect(screen.getByText("公开内容简介")).toBeInTheDocument();
  expect(privateBook).not.toHaveBeenCalled();
  expect(metadata).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "返回书库" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/library?q=公开&format=PDF"));
});

it("starts public reading only from the detail action", async () => {
  renderPublic("/library/books/public-1");
  fireEvent.click(await screen.findByRole("button", { name: "开始阅读" }));
  expect(await screen.findByText("阅读目标")).toBeInTheDocument();
});

it("does not fall back to private APIs for an unpublished book", async () => {
  vi.mocked(api.getDisplayBook).mockRejectedValue(new ApiRequestError("未找到公开书籍", 404, "DISPLAY_BOOK_NOT_FOUND"));
  const privateBook = vi.spyOn(api, "getBook");
  const metadata = vi.spyOn(api, "getBookMetadata");
  renderPublic("/library/books/private-1");
  expect(await screen.findByRole("heading", { name: "404" })).toBeInTheDocument();
  expect(privateBook).not.toHaveBeenCalled();
  expect(metadata).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "开始阅读" })).not.toBeInTheDocument();
});


it("shows complete public bibliography with a content-width format tag, omits 作者简介/目录/status toggles, and uses only public queries", async () => {
  vi.mocked(api.getDisplayBookMetadata).mockResolvedValue({
    id: book.id,
    title: "完整书名",
    subtitle: "副标题",
    authors: ["甲", "乙"],
    translators: ["译者姓名"],
    language: "ru",
    publisher: "公开出版社",
    publishedDate: "2020",
    isbn: "9780000000000",
    identifiers: [{ type: "ISBN", value: "9780000000000" }, { type: "DOI", value: "10.1000/public" }],
    rating: 4,
    series: "丛书名",
    seriesIndex: 2,
    tags: ["俄语标签"],
    subjectCodes: ["F"],
    knowledgeTerms: ["公开知识条目"],
    sources: {},
  });
  vi.mocked(api.getDisplayBookBibliographySource).mockResolvedValue({ description: "原书简介", authorBiography: "原书作者介绍" });
  const privateMetadata = vi.spyOn(api, "getBookMetadata");
  const privateSource = vi.spyOn(api, "getBookBibliographySource");
  renderPublic("/library/books/public-1");
  expect(await screen.findByRole("heading", { name: "完整书名" })).toBeInTheDocument();
  for (const text of ["副标题", "甲 / 乙", "译者姓名", "公开出版社", "ISBN: 9780000000000", "DOI: 10.1000/public", "丛书名", "俄语标签", "公开知识条目", "原书简介"]) {
    expect(await screen.findByText(text)).toBeInTheDocument();
  }
  const tag = screen.getByText("PDF");
  expect(tag.parentElement).toHaveStyle({ display: "flex", flexDirection: "row" });
  expect(tag).toHaveStyle({ maxWidth: "100%" });
  expect(privateMetadata).not.toHaveBeenCalled();
  expect(privateSource).not.toHaveBeenCalled();
  for (const forbidden of ["原书作者介绍", "作者简介", "作者介绍", "目录"]) {
    expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: forbidden })).not.toBeInTheDocument();
  }
  expect(screen.queryByRole("group", { name: "书籍状态" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "编辑元信息" })).not.toBeInTheDocument();
});

it("keeps manual empty bibliography fields instead of replacing them with source values", async () => {
  vi.mocked(api.getDisplayBookMetadata).mockResolvedValue({ id: book.id, title: book.title, authors: [book.author], translators: [], tags: [], sources: { description: "MANUAL", authorBiography: "MANUAL" } });
  renderPublic("/library/books/public-1");
  await screen.findByRole("heading", { name: book.title, level: 2 });
  await waitFor(() => expect(screen.queryByLabelText("正在加载元数据")).not.toBeInTheDocument());
  expect(api.getDisplayBookBibliographySource).not.toHaveBeenCalled();
  expect(screen.queryByText("公开内容简介")).not.toBeInTheDocument();
});

it("does not display the encrypted PDF source banner on public book details", async () => {
  const reason = "PDF 已加密，无法读取补充资料。";
  vi.mocked(api.getDisplayBookMetadata).mockResolvedValue({ id: book.id, title: book.title, authors: [book.author], translators: [], tags: [], subjectCodes: [], sources: {} });
  vi.mocked(api.getDisplayBookBibliographySource).mockRejectedValue(new ApiRequestError(reason, 422, "BIBLIOGRAPHY_PDF_ENCRYPTED"));
  renderPublic("/library/books/public-1");

  await waitFor(() => expect(api.getDisplayBookBibliographySource).toHaveBeenCalledWith("public-1", expect.any(AbortSignal)));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(reason)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "重试原书信息" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: book.title, level: 2 })).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "简介" })).getByText("—")).toBeInTheDocument();
});

it("shows a temporary source failure reason and retries only the source request", async () => {
  vi.mocked(api.getDisplayBookMetadata).mockResolvedValue({ id: book.id, title: book.title, authors: [book.author], translators: [], tags: [], subjectCodes: [], sources: {} });
  const source = vi.mocked(api.getDisplayBookBibliographySource)
    .mockRejectedValueOnce(new ApiRequestError("书籍文件正在使用，请稍后重试。", 409, "FILE_LEASE_BUSY"))
    .mockResolvedValueOnce({ description: "重试后读取到的简介" });
  renderPublic("/library/books/public-1");

  expect(await screen.findByRole("alert")).toHaveTextContent("书籍文件正在使用，请稍后重试。");
  fireEvent.click(screen.getByRole("button", { name: "重试原书信息" }));

  expect(await screen.findByText("重试后读取到的简介")).toBeInTheDocument();
  expect(source).toHaveBeenCalledTimes(2);
  expect(api.getDisplayBook).toHaveBeenCalledTimes(1);
});

it("renders English public catalog and book detail copy when locale is en", async () => {
  render(
    <TestProviders locale="en" initialPath="/library?q=公开&format=PDF">
      <Routes>
        <Route path="/library" element={<PublicLibraryPage />} />
        <Route path="/library/books/:bookId" element={<BookDetailPage />} />
      </Routes>
    </TestProviders>,
  );
  expect(await screen.findByRole("heading", { name: "Library", level: 1 })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Public Catalog", level: 2 })).toBeInTheDocument();
  expect(await screen.findByText("Loaded 1 matching books")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "More actions for 公开书籍" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "View Details" }));
  expect(await screen.findByRole("heading", { name: "Book Details", level: 1 })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back to Library" })).toBeInTheDocument();
  expect(await screen.findByRole("region", { name: "Bibliographic Details" })).toBeInTheDocument();
});
