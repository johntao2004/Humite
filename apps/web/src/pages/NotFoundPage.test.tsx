import { fireEvent, render, screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { NotFoundPage } from "./NotFoundPage";

describe("NotFoundPage", () => {
  it("renders 404 page and navigates back to library in zh-CN", () => {
    render(
      <TestProviders initialPath="/missing" locale="zh-CN">
        <Routes>
          <Route path="/missing" element={<NotFoundPage />} />
          <Route path="/library" element={<div>Library Target</div>} />
        </Routes>
      </TestProviders>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "404" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "页面不存在" })).toBeInTheDocument();
    expect(screen.getByText("原因：访问的页面不存在，链接可能已失效或地址输入有误。")).toBeInTheDocument();
    expect(screen.getByText("错误代码：PAGE_NOT_FOUND")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返回藏书" }));
    expect(screen.getByText("Library Target")).toBeInTheDocument();
  });

  it("renders 404 page and navigates back to library in en", () => {
    render(
      <TestProviders initialPath="/missing" locale="en">
        <Routes>
          <Route path="/missing" element={<NotFoundPage />} />
          <Route path="/library" element={<div>Library Target</div>} />
        </Routes>
      </TestProviders>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "404" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Page not found" })).toBeInTheDocument();
    expect(
      screen.getByText("Reason: This page does not exist. The link may be broken or the address may be incorrect."),
    ).toBeInTheDocument();
    expect(screen.getByText("Error code: PAGE_NOT_FOUND")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to library" }));
    expect(screen.getByText("Library Target")).toBeInTheDocument();
  });
});
