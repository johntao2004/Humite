// 验证路由守卫的 401、403 与允许角色分支，不把客户端守卫当作服务端授权替代。
// Checks 401, 403 and allowed-role route branches without treating client guards as server authorization.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { TestProviders } from "../test/TestProviders";
import { RequireAuth, useAuth } from "./AuthContext";

const owner = {
  id: "user-owner",
  username: "owner",
  displayName: "林",
  role: "OWNER" as const,
  mustChangePassword: false,
};

const member = {
  id: "user-member",
  username: "member",
  displayName: "家庭成员",
  role: "MEMBER" as const,
  mustChangePassword: false,
};

function LoginStateProbe() {
  const location = useLocation();
  return <div>登录返回位置：{(location.state as { from?: string } | null)?.from}</div>;
}

function renderProtectedRoute(initialPath: string, roles?: Array<"OWNER" | "ADMIN" | "MEMBER">) {
  return render(
    <TestProviders initialPath={initialPath}>
      <Routes>
        <Route
          path="/admin/users"
          element={<RequireAuth roles={roles}><div>用户管理私密内容</div></RequireAuth>}
        />
        <Route path="/login" element={<LoginStateProbe />} />
      </Routes>
    </TestProviders>,
  );
}

describe("RequireAuth", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("intercepts a signed-out direct route with an explicit 401 page", () => {
    renderProtectedRoute("/admin/users?tab=active#staff", ["OWNER", "ADMIN"]);

    expect(screen.getByRole("heading", { name: "需要登录" })).toBeInTheDocument();
    expect(screen.getByRole("heading", {level: 1, name: "401"})).toBeInTheDocument();
    expect(screen.queryByText("用户管理私密内容")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "登录" }));
    expect(screen.getByText("登录返回位置：/admin/users?tab=active#staff")).toBeInTheDocument();
  });

  it("shows an explicit 403 page instead of silently redirecting a member", () => {
    sessionStorage.setItem("humite-demo-session", JSON.stringify(member));
    renderProtectedRoute("/admin/users", ["OWNER", "ADMIN"]);

    expect(screen.getByRole("heading", { name: "权限受限" })).toBeInTheDocument();
    expect(screen.getByRole("heading", {level: 1, name: "403"})).toBeInTheDocument();
    expect(screen.queryByText("用户管理私密内容")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回藏书库" })).toHaveAttribute("href", "/library/all");
  });

  it("renders the route for an allowed role", () => {
    sessionStorage.setItem("humite-demo-session", JSON.stringify(owner));
    renderProtectedRoute("/admin/users", ["OWNER", "ADMIN"]);

    expect(screen.getByText("用户管理私密内容")).toBeInTheDocument();
    expect(screen.queryByRole("heading", {level: 1, name: "401"})).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", {level: 1, name: "403"})).not.toBeInTheDocument();
  });

  it("updates user preferredLanguage without password and persists to demo session storage", async () => {
    sessionStorage.setItem("humite-demo-session", JSON.stringify(owner));
    function PreferenceProbe() {
      const { user, updateLanguagePreference } = useAuth();
      return (
        <div>
          <output data-testid="pref">{user?.preferredLanguage ?? "null"}</output>
          <button onClick={() => void updateLanguagePreference("en")}>set-en</button>
          <button onClick={() => void updateLanguagePreference(null)}>set-auto</button>
        </div>
      );
    }
    render(<TestProviders><PreferenceProbe /></TestProviders>);
    expect(screen.getByTestId("pref")).toHaveTextContent("null");

    fireEvent.click(screen.getByRole("button", { name: "set-en" }));
    await waitFor(() => expect(screen.getByTestId("pref")).toHaveTextContent("en"));
    expect(JSON.parse(sessionStorage.getItem("humite-demo-session")!).preferredLanguage).toBe("en");

    fireEvent.click(screen.getByRole("button", { name: "set-auto" }));
    await waitFor(() => expect(screen.getByTestId("pref")).toHaveTextContent("null"));
    expect(JSON.parse(sessionStorage.getItem("humite-demo-session")!).preferredLanguage).toBeNull();
  });

  it("ignores stale out-of-order updateLanguagePreference responses via authRevision", async () => {
    sessionStorage.setItem("humite-demo-session", JSON.stringify(owner));
    let resolveEn!: (user: typeof owner & { preferredLanguage: "en" }) => void;
    let resolveZh!: (user: typeof owner & { preferredLanguage: "zh-CN" }) => void;
    vi.spyOn(api, "updateLanguagePreference")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveEn = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveZh = resolve; }));

    function RaceProbe() {
      const { user, updateLanguagePreference } = useAuth();
      return (
        <div>
          <output data-testid="pref">{user?.preferredLanguage ?? "null"}</output>
          <button onClick={() => void updateLanguagePreference("en")}>pref-en</button>
          <button onClick={() => void updateLanguagePreference("zh-CN")}>pref-zh</button>
        </div>
      );
    }

    render(<TestProviders><RaceProbe /></TestProviders>);
    fireEvent.click(screen.getByRole("button", { name: "pref-en" }));
    fireEvent.click(screen.getByRole("button", { name: "pref-zh" }));

    await act(async () => {
      resolveZh({ ...owner, preferredLanguage: "zh-CN" });
    });
    expect(screen.getByTestId("pref")).toHaveTextContent("zh-CN");

    await act(async () => {
      resolveEn({ ...owner, preferredLanguage: "en" });
    });
    expect(screen.getByTestId("pref")).toHaveTextContent("zh-CN");
    expect(JSON.parse(sessionStorage.getItem("humite-demo-session")!).preferredLanguage).toBe("zh-CN");
  });
});
