import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { AccessDeniedPage } from "./AccessDeniedPage";

describe("AccessDeniedPage", () => {
  it("renders 401 authentication required in zh-CN and en", () => {
    const zh = render(
      <TestProviders locale="zh-CN">
        <AccessDeniedPage reason="AUTHENTICATION_REQUIRED" returnTo="/vault?tab=1" />
      </TestProviders>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "401" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "需要登录" })).toBeInTheDocument();
    expect(screen.getByText("原因：尚未登录或登录已过期，请登录后访问此页面。")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "登录" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "公开书目" })).toHaveAttribute("href", "/library");
    zh.unmount();

    render(
      <TestProviders locale="en">
        <AccessDeniedPage reason="AUTHENTICATION_REQUIRED" returnTo="/vault?tab=1" />
      </TestProviders>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "401" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Sign in required" })).toBeInTheDocument();
    expect(
      screen.getByText("Reason: You are not signed in or your session has expired. Please sign in to access this page."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Public catalog" })).toHaveAttribute("href", "/library");
  });

  it("renders 403 insufficient role in zh-CN and en", () => {
    const zh = render(
      <TestProviders locale="zh-CN">
        <AccessDeniedPage reason="INSUFFICIENT_ROLE" returnTo="/settings" />
      </TestProviders>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "权限受限" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回藏书库" })).toHaveAttribute("href", "/library/all");
    expect(screen.getByRole("link", { name: "公开书目" })).toHaveAttribute("href", "/library");
    zh.unmount();

    render(
      <TestProviders locale="en">
        <AccessDeniedPage reason="INSUFFICIENT_ROLE" returnTo="/settings" />
      </TestProviders>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Access denied" })).toBeInTheDocument();
    expect(
      screen.getByText("Reason: Your account does not have permission to access this page. Contact the site owner to verify role permissions."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to library" })).toHaveAttribute("href", "/library/all");
    expect(screen.getByRole("link", { name: "Public catalog" })).toHaveAttribute("href", "/library");
  });
});
