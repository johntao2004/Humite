import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyReading } from "../content/api";
import { setActiveLocale } from "../../i18n/active-locale";
import { I18nProvider } from "../../i18n/I18nContext";
import type { AppLocale } from "../../i18n/types";
import { HumiteThemeProvider } from "../../theme/HumiteThemeProvider";
import * as files from "./files";
import { VaultReader } from "./VaultReader";

vi.mock("pdfjs-dist", () => ({
  PDFDataRangeTransport: class {},
}));

vi.mock("../../components/readers/EpubDocumentReader", () => ({
  default: ({ contentUrl }: { contentUrl: string }) => <div data-testid="epub-reader">{contentUrl}</div>,
}));

describe("VaultReader live locale switching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setActiveLocale("zh-CN");
  });

  it("does not revoke objectUrl or re-decrypt on live locale switch", async () => {
    const decryptSpy = vi.spyOn(files, "decryptFile").mockResolvedValue(new Uint8Array([1, 2, 3]));
    const cleanSpy = vi.spyOn(files, "privateEpub").mockResolvedValue(new Uint8Array([4, 5, 6]));
    const createUrl = vi.fn(() => "blob:vault-book-1");
    const revokeUrl = vi.fn();
    const oldCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const oldRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeUrl });

    try {
      const item: files.UnlockedObject = {
        id: "vault-1",
        manifest: "sealed",
        state: "sealed",
        revision: 1,
        chunk_count: 1,
        metadata: { version: 1, title: "Encrypted Book", format: "EPUB", size: 3, chunks: 1 },
        reading: emptyReading(),
      };
      const master = new Uint8Array(32).fill(9);

      function Harness() {
        const [locale, setLocale] = useState<AppLocale>("zh-CN");
        const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
        return (
          <QueryClientProvider client={client}>
            <MemoryRouter>
              <I18nProvider forcedLocale={locale}>
                <HumiteThemeProvider>
                  <button type="button" onClick={() => setLocale("en")}>Switch to English</button>
                  <VaultReader item={item} master={master} onClose={vi.fn()} onState={vi.fn()} />
                </HumiteThemeProvider>
              </I18nProvider>
            </MemoryRouter>
          </QueryClientProvider>
        );
      }

      const view = render(<Harness />);
      await waitFor(() => expect(screen.getByTestId("epub-reader")).toHaveTextContent("blob:vault-book-1"));
      expect(screen.getByRole("button", { name: "保存并返回" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "保存记录" })).toBeInTheDocument();
      expect(decryptSpy).toHaveBeenCalledTimes(1);
      expect(cleanSpy).toHaveBeenCalledTimes(1);
      expect(revokeUrl).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));

      expect(await screen.findByRole("button", { name: "Save & Back" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save Progress" })).toBeInTheDocument();
      expect(decryptSpy).toHaveBeenCalledTimes(1);
      expect(cleanSpy).toHaveBeenCalledTimes(1);
      expect(revokeUrl).not.toHaveBeenCalled();

      view.unmount();
      expect(revokeUrl).toHaveBeenCalledWith("blob:vault-book-1");
    } finally {
      if (oldCreate) Object.defineProperty(URL, "createObjectURL", oldCreate);
      else delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
      if (oldRevoke) Object.defineProperty(URL, "revokeObjectURL", oldRevoke);
      else delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
    }
  });
});
