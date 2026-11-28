import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { api, ApiRequestError } from "../api/client";
import { HttpErrorPage, pageFailure, RequestErrorPage } from "./HttpErrorPage";

afterEach(() => vi.restoreAllMocks());

it.each([400, 401, 403, 404, 405, 408, 409, 413, 415, 422, 429, 500, 502, 503, 504])("retains HTTP %s diagnostics in a full-page surface", status => {
  render(<TestProviders><HttpErrorPage failure={pageFailure(new ApiRequestError("可供排查的原因", status, "TEST_ERROR", "test-trace-12345678"))} /></TestProviders>);
  const page = screen.getByRole("alert", { name: "错误页面" });
  expect(screen.getByRole('heading', {level: 1, name: String(status)})).toHaveClass('http-error-status');
  expect(page).toHaveTextContent("原因：可供排查的原因");
  expect(page).toHaveTextContent("错误代码：TEST_ERROR");
  expect(page).toHaveTextContent("请求标识：test-trace-12345678");
});
it.each([[401, '需要登录'], [403, '权限受限'], [404, '页面不存在'], [500, '服务器异常']] as const)('labels HTTP %s with a direct text heading', (status, label) => {
  render(<TestProviders><HttpErrorPage failure={{status, code: 'TEST', reason: '请求未完成'}} /></TestProviders>);
  expect(screen.getByRole('heading', {level: 2, name: label})).toBeInTheDocument();
});
it("does not invent an HTTP 500 for a connection failure", () => {
  render(<TestProviders><HttpErrorPage failure={pageFailure(new Error("连接书库服务超时"))} /></TestProviders>);
  expect(screen.getByRole("alert")).toHaveTextContent("CONNECTION_ERROR");
  expect(screen.getByRole("alert")).not.toHaveTextContent("500");
});

it("omits terminal title punctuation while retaining internal punctuation and the diagnostic sentence", () => {
  render(<TestProviders><HttpErrorPage title="权限未确认，请重试。" failure={{code: "CONNECTION_ERROR", reason: "请求失败，请稍后再试。"}} /></TestProviders>);
  expect(screen.getByRole("heading", {level: 1})).toHaveTextContent(/^权限未确认，请重试$/);
  expect(screen.getByRole("alert")).toHaveTextContent("原因：请求失败，请稍后再试。");
});

it.each([400, 500, 502])("orders prominent HTTP %s status before reason and diagnostic codes", status => {
  render(<TestProviders><HttpErrorPage failure={{ status, code: "GATEWAY_ERROR", reason: "上游服务暂不可用。", traceId: "trace-502" }} /></TestProviders>);
  const heading = screen.getByRole("heading", { level: 1, name: String(status) });
  const reason = screen.getByText("原因：上游服务暂不可用。");
  const code = screen.getByText("错误代码：GATEWAY_ERROR");
  const trace = screen.getByText("请求标识：trace-502");

  expect(heading).toHaveClass("http-error-status");
  expect(heading.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(reason.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(code.compareDocumentPosition(trace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("localizes HTTP error diagnostics, PASSWORD_CHANGE_REQUIRED action, and RequestErrorPage in English", () => {
  const first = render(
    <TestProviders locale="en">
      <HttpErrorPage failure={pageFailure(new ApiRequestError("Forbidden resource", 403, "FORBIDDEN", "trace-en-1"), "en")} />
    </TestProviders>,
  );
  const page = screen.getByRole("alert", { name: "Error page" });
  expect(screen.getByRole("heading", { level: 2, name: "Access denied" })).toBeInTheDocument();
  expect(page).toHaveTextContent("Reason: Forbidden resource");
  expect(page).toHaveTextContent("Error code: FORBIDDEN");
  expect(page).toHaveTextContent("Request ID: trace-en-1");
  first.unmount();

  const second = render(
    <TestProviders locale="en">
      <HttpErrorPage failure={{ status: 401, code: "PASSWORD_CHANGE_REQUIRED", reason: "Password update needed" }} />
    </TestProviders>,
  );
  expect(screen.getByRole("heading", { level: 2, name: "Sign in again required" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Return to sign in" })).toBeInTheDocument();
  second.unmount();

  render(
    <TestProviders locale="en">
      <RequestErrorPage error="unknown" onRetry={() => undefined} retrying />
    </TestProviders>,
  );
  expect(screen.getByText("Reason: Temporarily unable to connect to the library service. Please try again later.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retrying…" })).toBeDisabled();
});

it("falls back to localized logoutFailed when ReturnToLogin receives an empty-message Error", async () => {
  vi.spyOn(api, "logout").mockRejectedValueOnce(new Error(""));
  render(
    <TestProviders locale="en">
      <HttpErrorPage failure={{ status: 401, code: "PASSWORD_CHANGE_REQUIRED", reason: "Password update needed" }} />
    </TestProviders>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Return to sign in" }));
  expect(await screen.findByText("Failed to end current session. Please try again.")).toBeInTheDocument();
});

it("falls back to localized connection reason when pageFailure receives a whitespace-only Error", async () => {
  const { pageFailure } = await import("./HttpErrorPage");
  expect(pageFailure(new Error("   "), "en")).toEqual({
    code: "CONNECTION_ERROR",
    reason: "Temporarily unable to connect to the library service. Please try again later.",
  });
});
