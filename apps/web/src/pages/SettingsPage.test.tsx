import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import type { AppLocale } from "../domain/types";
import { TestProviders } from "../test/TestProviders";
import { SettingsPage } from "./SettingsPage";

const authState = vi.hoisted(() => ({ role: "OWNER" as "OWNER" | "ADMIN" | "MEMBER" }));
vi.mock("../auth/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/AuthContext")>();
  return { ...actual, useAuth: () => ({ user: { role: authState.role } }),
    RequireAuth: ({ children, roles }: any) => (!roles || roles.includes(authState.role)) ? children : <p role="alert">权限不足</p> };
});
vi.mock("./UsersPage", () => ({ UsersPage: () => <p>用户面板</p> }));
vi.mock("./ActiveSessionsPage", () => ({ ActiveSessionsPage: () => <p>会话面板</p> }));
vi.mock("./LoginLogsPage", () => ({ LoginLogsPage: () => <p>登录面板</p> }));
vi.mock("./SecuritySettingsPage", () => ({ SecuritySettingsPage: () => <p>安全面板</p> }));
vi.mock("./FileOperationsPage", () => ({ FileOperationsPage: () => <p>任务面板</p> }));
vi.mock("./RecycleBinPage", () => ({ RecycleBinPage: () => <p>回收站面板</p> }));
vi.mock("./LibraryRootsPage", () => ({ LibraryRootsPage: () => <p>书库面板</p> }));
vi.mock("./ReaderFontsPage", () => ({ ReaderFontsPage: () => <p>字体面板</p> }));
vi.mock("./AiSettingsPage", () => ({ AiSettingsPage: () => <p>AI 面板</p> }));
vi.mock("./MetadataProviderSettingsPage", () => ({ MetadataProviderSettingsPage: () => <p>元数据来源面板</p> }));
vi.mock("./MailSettingsPage", () => ({ MailSettingsPage: () => <p>邮件面板</p> }));
vi.mock("./SiteSettingsPage", () => ({ SiteSettingsPage: () => <p>网站面板</p> }));
vi.mock("./SystemUpdatesPage", () => ({ SystemUpdatesPage: () => <p>系统更新面板</p> }));
vi.mock("./SystemAboutPage", () => ({ SystemAboutPage: () => <p>关于面板</p> }));

function History() {
  const location = useLocation(); const navigate = useNavigate();
  return <><output data-testid="destination">{location.pathname}{location.hash}</output><button onClick={() => navigate(-1)}>后退</button></>;
}
function renderSettings(initialPath: string, locale: AppLocale = "zh-CN") {
  return render(<TestProviders initialPath={initialPath} locale={locale}><Routes>
    <Route path="/settings" element={<><SiteLanguageMenu /><SettingsPage /><History /></>} />
    <Route path="/profile" element={<History />} /><Route path="/library" element={<History />} />
  </Routes></TestProviders>);
}
beforeEach(() => { authState.role = "OWNER"; });
afterEach(() => { localStorage.clear(); });

it("groups settings and mounts only the chosen panel while preserving browser history", async () => {
  renderSettings("/settings#reader-fonts");
  expect(await screen.findByText("字体面板")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "网站阅读" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByText("书库面板")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "馆藏文件" }));
  expect(await screen.findByText("书库面板")).toBeInTheDocument();
  expect(screen.getByTestId("destination")).toHaveTextContent("#catalog/library-roots");
  expect(screen.queryByText("字体面板")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("后退"));
  expect(await screen.findByText("字体面板")).toBeInTheDocument();
  expect(screen.getByTestId("destination")).toHaveTextContent("#services/reader-fonts");
});

it("places file tasks and the recycle bin under catalog management", async () => {
  renderSettings("/settings#users/operations");
  expect(await screen.findByText("任务面板")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "馆藏文件" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "回收站" }));
  expect(await screen.findByText("回收站面板")).toBeInTheDocument();
  expect(screen.queryByText("任务面板")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "用户权限" }));
  expect(await screen.findByText("用户面板")).toBeInTheDocument();
  const group = screen.getByRole("region", { name: "用户权限" });
  expect(within(group).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["用户列表", "角色权限"]);
});

it("keeps owner-only services hidden from administrators including direct legacy hashes", async () => {
  const owner = renderSettings("/settings#mail");
  expect(await screen.findByText("邮件面板")).toBeInTheDocument(); owner.unmount();
  authState.role = "ADMIN";
  renderSettings("/settings#services/mail");
  expect(await screen.findByRole("heading", {level: 1, name: "403"})).toBeInTheDocument();
  expect(screen.queryByText("邮件面板")).not.toBeInTheDocument();
  expect(screen.queryByText("字体面板")).not.toBeInTheDocument();
});

it("denies members without mounting administrative panels", async () => {
  authState.role = "MEMBER"; renderSettings("/settings#reader-fonts");
  expect(await screen.findByRole("heading", {level: 1, name: "403"})).toBeInTheDocument();
  expect(screen.queryByText("字体面板")).not.toBeInTheDocument();
  expect(screen.queryByText("书库面板")).not.toBeInTheDocument();
});

it.each([
  ["#library-roots", "书库面板", "#catalog/library-roots"],
  ["#file-operations", "任务面板", "#catalog/operations"],
  ["#users/operations", "任务面板", "#catalog/operations"],
  ["#reader-fonts", "字体面板", "#services/reader-fonts"],
  ["#personalization", "网站面板", "#services/personalization"],
  ["#ai", "AI 面板", "#services/ai"],
  ["#services/metadata", "元数据来源面板", "#services/metadata"],
  ["#users", "用户面板", "#users"],
  ["#users/sessions", "会话面板", "#users/sessions"],
  ["#users/logins", "登录面板", "#users/logins"],
  ["#users/security", "安全面板", "#users/security"],
  ["#updates", "系统更新面板", "#system/updates"],
  ["#system/updates", "系统更新面板", "#system/updates"],
  ["#about", "关于面板", "#system/about"],
  ["#system/about", "关于面板", "#system/about"],
])("retains bookmarked panel %s", async (hash, panel, canonical) => {
  renderSettings(`/settings${hash}`);
  expect(await screen.findByText(panel)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByTestId("destination")).toHaveTextContent(canonical));
});

it.each([["#recovery-email", "/profile"], ["#display-books", "/library"]])("preserves legacy account/catalog redirect %s", async (hash, destination) => {
  renderSettings(`/settings${hash}`);
  await waitFor(() => expect(screen.getByTestId("destination")).toHaveTextContent(destination));
  expect(screen.queryByText("书库面板")).not.toBeInTheDocument();
});
it("opens catalog management by default", async () => {
  renderSettings("/settings");
  expect(await screen.findByText("书库面板")).toBeInTheDocument();
  expect(screen.getAllByRole("tab").slice(0, 6).map(tab => tab.textContent)).toEqual(["馆藏文件", "用户权限", "登录安全", "网站阅读", "外部服务", "系统更新"]);
});

it("allows administrators to view system updates and about while denying members", async () => {
  authState.role = "ADMIN";
  const adminView = renderSettings("/settings#system/updates");
  expect(await screen.findByText("系统更新面板")).toBeInTheDocument();
  expect(within(screen.getByRole("tablist", { name: "系统更新子分区" })).getAllByRole("tab").map(tab => tab.textContent)).toEqual([
    "系统更新",
    "关于与版权",
  ]);
  fireEvent.click(screen.getByRole("tab", { name: "关于与版权" }));
  expect(await screen.findByText("关于面板")).toBeInTheDocument();
  expect(screen.getByTestId("destination")).toHaveTextContent("#system/about");
  adminView.unmount();

  authState.role = "MEMBER";
  const memberUpdates = renderSettings("/settings#system/updates");
  expect(await screen.findByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(screen.queryByText("系统更新面板")).not.toBeInTheDocument();
  memberUpdates.unmount();

  renderSettings("/settings#system/about");
  expect(await screen.findByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(screen.queryByText("关于面板")).not.toBeInTheDocument();
});

it("separates security monitoring from user administration and groups external providers", async () => {
  renderSettings("/settings#users/sessions");
  expect(await screen.findByText("会话面板")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "登录安全" })).toHaveAttribute("aria-selected", "true");
  expect(within(screen.getByRole("region", { name: "登录安全" })).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["安全策略", "登录会话", "登录日志"]);
  fireEvent.click(screen.getByRole("tab", { name: "外部服务" }));
  expect(await screen.findByText("AI 面板")).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "外部服务" })).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["AI 服务", "书目信息来源", "邮件服务"]);
  expect(screen.queryByText("网站面板")).not.toBeInTheDocument();
});

it("supports arrow-key navigation on desktop group and subsection tabs", async () => {
  renderSettings("/settings#catalog/library-roots");
  const catalogTab = await screen.findByRole("tab", { name: "馆藏文件" });
  fireEvent.keyDown(catalogTab, { key: "ArrowDown" });
  expect(await screen.findByText("用户面板")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "用户权限" })).toHaveAttribute("aria-selected", "true");

  fireEvent.keyDown(screen.getByRole("tab", { name: "用户权限" }), { key: "ArrowDown" });
  expect(await screen.findByText("安全面板")).toBeInTheDocument();
  const subTab = screen.getByRole("tab", { name: "安全策略" });
  fireEvent.keyDown(subTab, { key: "ArrowRight" });
  expect(await screen.findByText("会话面板")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "登录会话" })).toHaveAttribute("aria-selected", "true");
});

it("localizes SettingsPage title, groups, subsections, and aria-labels in English and switches live", async () => {
  renderSettings("/settings#users", "en");
  expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Settings sections" })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Settings groups" })).toBeInTheDocument();
  expect(screen.getAllByRole("tab").slice(0, 6).map(tab => tab.textContent)).toEqual([
    "Catalog & Files",
    "Users & Permissions",
    "Sign-in & Security",
    "Website & Reading",
    "External Services",
    "System & Updates",
  ]);
  const usersRegion = screen.getByRole("region", { name: "Users & Permissions" });
  expect(within(usersRegion).getByRole("tablist", { name: "Users & Permissions subsections" })).toBeInTheDocument();
  expect(within(usersRegion).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["Users", "Role Permissions"]);

  fireEvent.click(screen.getByRole("tab", { name: "External Services" }));
  expect(await screen.findByText("AI 面板")).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "External Services" })).getAllByRole("tab").map(tab => tab.textContent)).toEqual([
    "AI Services",
    "Metadata Sources",
    "Mail Service",
  ]);

  // Switch live back to zh-CN
  fireEvent.click(screen.getByRole("button", { name: "Switch language" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "简体中文" }));
  expect(await screen.findByRole("heading", { name: "管理设置" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "设置分区" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "外部服务" })).toHaveAttribute("aria-selected", "true");
});
