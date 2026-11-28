import { fireEvent, render, screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "../api/errors";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import { articleCollections } from "../features/article-collections/api";
import { getActiveLocale } from "../i18n/active-locale";
import { TestProviders } from "../test/TestProviders";
import { ArticleCollectionDetailPage } from "./ArticleCollectionDetailPage";

vi.mock("../auth/permissions", () => ({
  usePermissions: () => ({
    can: (permission: string) => permission === "articles.collections.details.view",
  }),
}));

describe("ArticleCollectionDetailPage", () => {
  beforeEach(() => {
    sessionStorage.setItem(
      "humite-demo-session",
      JSON.stringify({ id: "owner-1", username: "owner", displayName: "Owner", role: "OWNER", mustChangePassword: false }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("refetches and re-localizes RequestErrorPage errors on live locale switch", async () => {
    const getSpy = vi.spyOn(articleCollections, "get").mockImplementation(async () => {
      throw new ApiRequestError(
        getActiveLocale() === "en" ? "Article collection not found." : "未找到该文章合集。",
        404,
        "COLLECTION_NOT_FOUND",
      );
    });

    render(
      <TestProviders initialPath="/article-collections/missing-col">
        <SiteLanguageMenu />
        <Routes>
          <Route path="/article-collections/:collectionId" element={<ArticleCollectionDetailPage />} />
        </Routes>
      </TestProviders>,
    );

    expect(await screen.findByText("原因：未找到该文章合集。")).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    expect(await screen.findByText("Reason: Article collection not found.")).toBeInTheDocument();
    expect(screen.queryByText(/未找到该文章合集/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Collections" })).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledTimes(2);
  });
});
