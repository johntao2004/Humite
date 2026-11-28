import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { RefreshButton } from "./buttons";
import { getEmptyStateTitle, useEmptyStateCopy } from "./empty-state-copy";
import { CircularProgress } from "./feedback";
import { Breadcrumbs } from "./primitives";

function EmptyCopyProbe() {
  const copy = useEmptyStateCopy();
  return <output data-testid="catalog-empty">{copy.catalog}</output>;
}

describe("empty-state copy and shared UI chrome labels", () => {
  it("returns localized empty-state titles in zh-CN and en", () => {
    expect(getEmptyStateTitle("catalog", "zh-CN")).toBe("暂无书籍");
    expect(getEmptyStateTitle("catalog", "en")).toBe("No books yet");
    expect(getEmptyStateTitle("recycleBin", "en")).toBe("Recycle bin is empty");
    expect(getEmptyStateTitle("annotations", "en")).toBe("No annotations yet");
  });

  it("renders CircularProgress, RefreshButton, Breadcrumbs, and useEmptyStateCopy in English", () => {
    render(
      <TestProviders locale="en">
        <CircularProgress />
        <RefreshButton />
        <Breadcrumbs>
          <span>Library</span>
          <span>Books</span>
        </Breadcrumbs>
        <EmptyCopyProbe />
      </TestProviders>,
    );

    expect(screen.getByRole("progressbar", { name: "Loading" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumbs" })).toBeInTheDocument();
    expect(screen.getByTestId("catalog-empty")).toHaveTextContent("No books yet");
  });
});
