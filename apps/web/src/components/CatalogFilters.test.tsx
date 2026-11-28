import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogFilters } from "./CatalogFilters";
import { MOBILE_VIEWPORT_MEDIA_QUERY } from "../hooks/useIsMobileViewport";
import { TestProviders } from "../test/TestProviders";

function renderMobileFilters({
  format = "ALL",
  sort = "recent",
  extraFilterCount = 0,
  locale = "zh-CN",
}: {
  format?: string;
  sort?: string;
  extraFilterCount?: number;
  locale?: "zh-CN" | "en";
}) {
  return render(
    <TestProviders locale={locale}>
      <CatalogFilters
        extraFilterCount={extraFilterCount}
        filter={{
          label: locale === "en" ? "Format" : "格式",
          value: format,
          onChange: vi.fn(),
          options: [
            { value: "ALL", label: locale === "en" ? "All Formats" : "全部格式" },
            { value: "EPUB", label: "EPUB" },
            { value: "PDF", label: "PDF" },
          ],
        }}
        sort={{
          label: locale === "en" ? "Sort" : "排序",
          value: sort,
          onChange: vi.fn(),
          options: [
            { value: "recent", label: locale === "en" ? "Recently Added" : "最近入库" },
            { value: "title", label: locale === "en" ? "By Title" : "按书名" },
            { value: "author", label: locale === "en" ? "By Author" : "按作者" },
          ],
        }}
      />
    </TestProviders>,
  );
}

describe("CatalogFilters mobile filter badge", () => {
  beforeEach(() => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === MOBILE_VIEWPORT_MEDIA_QUERY,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders plain filter button without count for defaults", () => {
    renderMobileFilters({ format: "ALL", sort: "recent", extraFilterCount: 0 });
    expect(screen.getByRole("button", { name: "筛选" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /筛选 \(/ })).not.toBeInTheDocument();
  });

  it("counts format filter once without double-counting", () => {
    renderMobileFilters({ format: "EPUB", sort: "recent", extraFilterCount: 0 });
    expect(screen.getByRole("button", { name: "筛选 (1)" })).toBeInTheDocument();
  });

  it("adds extraFilterCount to active control filters", () => {
    renderMobileFilters({ format: "EPUB", sort: "recent", extraFilterCount: 1 });
    expect(screen.getByRole("button", { name: "筛选 (2)" })).toBeInTheDocument();
  });

  it("counts sort selection once when non-default", () => {
    renderMobileFilters({ format: "ALL", sort: "title", extraFilterCount: 0 });
    expect(screen.getByRole("button", { name: "筛选 (1)" })).toBeInTheDocument();
  });

  it("renders English filter trigger labels when locale is en", () => {
    renderMobileFilters({ format: "EPUB", sort: "recent", extraFilterCount: 1, locale: "en" });
    expect(screen.getByRole("button", { name: "Filter (2)" })).toBeInTheDocument();
  });
});
