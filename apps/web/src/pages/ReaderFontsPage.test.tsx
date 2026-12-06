import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { ReaderFont } from "../domain/types";
import { TestProviders } from "../test/TestProviders";
import { PRESET_READER_FONTS } from "../components/readers/reader-fonts";
import { ReaderFontsPage } from "./ReaderFontsPage";

const fontsFixture: ReaderFont[] = [
  {
    id: "source-han-sans-sc",
    displayName: "思源黑体",
    familyName: "Source Han Sans SC",
    kind: "SANS",
    source: "PRESET",
    status: "ENABLED",
    format: "WOFF2",
    licenseNote: "SIL Open Font License 1.1",
  },
  {
    id: "custom-serif",
    displayName: "霞鹜文楷",
    familyName: "LXGW WenKai",
    kind: "SERIF",
    source: "CUSTOM",
    status: "ENABLED",
    format: "TTF",
    contentUrl: "/api/v1/reader-fonts/custom-serif/content",
    licenseNote: "OFL 1.1",
  },
];

beforeEach(() => {
  sessionStorage.setItem("humite-demo-session", JSON.stringify({
    id: "admin", username: "admin", displayName: "管理员", role: "ADMIN", mustChangePassword: false,
  }));
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("renders minimalist font cards with only displayName and switch, stripping preview copy, chips and license notes", async () => {
  vi.spyOn(api, "listReaderFontsForAdmin").mockResolvedValue(fontsFixture);
  render(<TestProviders><ReaderFontsPage /></TestProviders>);

  const presetCard = await screen.findByTestId("reader-font-card-source-han-sans-sc");
  const customCard = screen.getByTestId("reader-font-card-custom-serif");

  expect(screen.getByRole("heading", { name: "上传自定义字体" }).closest(".bk-settings-card")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "已安装字体" }).closest(".bk-settings-card")).not.toBeNull();
  expect(screen.getByLabelText("展示名称（可选）").closest(".bk-settings-field-grid")).not.toBeNull();
  expect(screen.queryByLabelText("来源 / 许可说明（可选）")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /拖拽或点击上传字体文件/ }).closest(".bk-settings-field-grid")).not.toBeNull();
  expect(presetCard.closest(".bk-settings-stack")).not.toBeNull();
  expect(presetCard.closest(".bk-settings-toggle-list")).not.toBeNull();
  expect(presetCard).toHaveClass("bk-settings-toggle-row");

  expect(within(presetCard).getByRole("heading", { name: "思源黑体" })).toBeInTheDocument();
  expect(within(presetCard).getByRole("switch", { name: "思源黑体为预设字体，已启用" })).toBeDisabled();

  const customHeading = within(customCard).getByRole("heading", { name: "霞鹜文楷" });
  expect(customHeading).toBeInTheDocument();
  expect(getComputedStyle(customHeading.parentElement!).flexDirection).toBe("row");
  expect(within(customCard).getByRole("switch", { name: "停用霞鹜文楷" })).toBeEnabled();

  for (const card of [presetCard, customCard]) {
    expect(within(card).queryByText(/Humite阅读正文预览/)).not.toBeInTheDocument();
    expect(within(card).queryByText("衬线")).not.toBeInTheDocument();
    expect(within(card).queryByText("无衬线")).not.toBeInTheDocument();
    expect(within(card).queryByText("预设")).not.toBeInTheDocument();
    expect(within(card).queryByText("自定义")).not.toBeInTheDocument();
    expect(within(card).queryByText(/OFL|License/i)).not.toBeInTheDocument();
  }
});

it("toggles custom font status cleanly", async () => {
  vi.spyOn(api, "listReaderFontsForAdmin").mockResolvedValue(fontsFixture);
  const setStatus = vi.spyOn(api, "setReaderFontStatus").mockResolvedValue({ ...fontsFixture[1], status: "DISABLED" });
  render(<TestProviders><ReaderFontsPage /></TestProviders>);

  const toggle = await screen.findByRole("switch", { name: "停用霞鹜文楷" });
  fireEvent.click(toggle);
  await waitFor(() => expect(setStatus).toHaveBeenCalledWith("custom-serif", "DISABLED"));
});

it("localizes ReaderFontsPage upload form, preset name, and switch aria-labels in English without extra status text", async () => {
  vi.spyOn(api, "listReaderFontsForAdmin").mockResolvedValue(fontsFixture);
  render(<TestProviders locale="en"><ReaderFontsPage /></TestProviders>);

  expect(await screen.findByRole("heading", { name: "Upload Custom Font" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Installed Fonts" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Drag & drop or click to upload font file/ })).toBeInTheDocument();
  expect(screen.getByLabelText("Display Name (Optional)")).toBeInTheDocument();
  expect(screen.getByLabelText("Font Style")).toBeInTheDocument();
  expect(screen.queryByLabelText("Source / License Note (Optional)")).not.toBeInTheDocument();

  const presetCard = await screen.findByTestId("reader-font-card-source-han-sans-sc");
  const customCard = screen.getByTestId("reader-font-card-custom-serif");
  expect(within(presetCard).getByRole("heading", { name: "Source Han Sans SC" })).toBeInTheDocument();
  expect(within(presetCard).getByRole("switch", { name: "Source Han Sans SC is a preset font and is enabled" })).toBeDisabled();
  expect(within(customCard).getByRole("switch", { name: "Disable 霞鹜文楷" })).toBeEnabled();

  // AGENTS.md:143-145: no visible Enabled/Disabled copy beside switches and no trailing divider/explanation.
  for (const card of [presetCard, customCard]) {
    expect(within(card).queryByText("Enabled")).not.toBeInTheDocument();
    expect(within(card).queryByText("Disabled")).not.toBeInTheDocument();
  }
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();

  // Unsupported font extension validation in English.
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const badFile = new File(["bad"], "bad.txt", { type: "text/plain" });
  fireEvent.change(fileInput, { target: { files: [badFile] } });
  expect(await screen.findByText("Only WOFF2, WOFF, TTF, and OTF font files are supported.")).toBeInTheDocument();
});

it("lists all built-in SIL OFL preset fonts with localized names and disabled preset switches", async () => {
  vi.spyOn(api, "listReaderFontsForAdmin").mockResolvedValue([...PRESET_READER_FONTS]);

  const { rerender } = render(<TestProviders locale="zh-CN"><ReaderFontsPage /></TestProviders>);
  for (const label of ["思源黑体", "霞鹜文楷", "朱雀仿宋", "Noto 宋体", "Noto 黑体", "Literata", "EB Garamond", "Inter"]) {
    expect(await screen.findByRole("heading", { name: label })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: `${label}为预设字体，已启用` })).toBeDisabled();
  }

  rerender(<TestProviders locale="en"><ReaderFontsPage /></TestProviders>);
  for (const label of ["Source Han Sans SC", "LXGW WenKai Screen", "Zhuque Fangsong", "Noto Serif SC", "Noto Sans SC", "Literata", "EB Garamond", "Inter"]) {
    expect(await screen.findByRole("heading", { name: label })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: `${label} is a preset font and is enabled` })).toBeDisabled();
  }
});

it("clears file input value in finally when upload fails so the same font file can be re-selected", async () => {
  vi.spyOn(api, "listReaderFontsForAdmin").mockResolvedValue(fontsFixture);
  const createSpy = vi.spyOn(api, "createReaderFont")
    .mockRejectedValueOnce(new Error("Upload failed"))
    .mockResolvedValueOnce({ ...fontsFixture[1], id: "retry-font", displayName: "retry" });
  vi.spyOn(api, "uploadReaderFontContent").mockResolvedValue({ ...fontsFixture[1], id: "retry-font", displayName: "retry" });

  render(<TestProviders locale="en"><ReaderFontsPage /></TestProviders>);
  await screen.findByRole("button", { name: /Drag & drop or click to upload font file/ });

  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const valueSetter = vi.fn();
  let currentValue = "C:\\fakepath\\retry.woff2";
  Object.defineProperty(fileInput, "value", {
    configurable: true,
    get: () => currentValue,
    set: (next: string) => {
      valueSetter(next);
      currentValue = next;
    },
  });

  const fontFile = new File(["wOF2data"], "retry.woff2", { type: "font/woff2" });
  fireEvent.change(fileInput, { target: { files: [fontFile] } });
  expect(await screen.findByText("Upload failed")).toBeInTheDocument();
  expect(valueSetter).toHaveBeenCalledWith("");
  expect(fileInput.value).toBe("");

  fireEvent.change(fileInput, { target: { files: [fontFile] } });
  expect(await screen.findByText("Font uploaded and enabled. It is now available in the reader.")).toBeInTheDocument();
  expect(createSpy).toHaveBeenCalledTimes(2);
});

it("uploads a custom font when dragging and dropping onto the font dropzone and triggers input on click", async () => {
  vi.spyOn(api, "listReaderFontsForAdmin").mockResolvedValue(fontsFixture);
  const createSpy = vi.spyOn(api, "createReaderFont").mockResolvedValue({
    ...fontsFixture[1],
    id: "dropped-font",
    displayName: "dropped",
    licenseNote: undefined,
  });
  const uploadSpy = vi.spyOn(api, "uploadReaderFontContent").mockResolvedValue({
    ...fontsFixture[1],
    id: "dropped-font",
    displayName: "dropped",
    licenseNote: undefined,
  });

  render(<TestProviders locale="zh-CN"><ReaderFontsPage /></TestProviders>);
  const dropzone = await screen.findByRole("button", { name: /拖拽或点击上传字体文件/ });
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  const inputClickSpy = vi.spyOn(fileInput, "click");
  fireEvent.click(dropzone);
  expect(inputClickSpy).toHaveBeenCalledTimes(1);

  const fontFile = new File(["wOF2data"], "dropped.woff2", { type: "font/woff2" });
  fireEvent.dragOver(dropzone, { dataTransfer: { files: [fontFile] } });
  expect(dropzone).toHaveClass("bk-font-upload-dropzone--active");

  fireEvent.drop(dropzone, { dataTransfer: { files: [fontFile] } });
  expect(dropzone).not.toHaveClass("bk-font-upload-dropzone--active");
  expect(await screen.findByText("字体已上传并启用，阅读器可以立即选择。")).toBeInTheDocument();
  expect(createSpy).toHaveBeenCalledWith({
    displayName: "dropped",
    kind: "SERIF",
    filename: "dropped.woff2",
    sizeBytes: fontFile.size,
  });
  expect(uploadSpy).toHaveBeenCalledWith("dropped-font", fontFile, expect.any(Function));
});