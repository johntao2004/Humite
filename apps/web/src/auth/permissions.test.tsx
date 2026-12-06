import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { PermissionBoundary, defaultGrants, permissionCatalog, permissionGroupKey, rolePermissionApi, routePermission, usePermissions } from "./permissions";
import { RolePermissionsPage } from "../pages/RolePermissionsPage";
import { AppShell } from "../components/AppShell";
import { articlesNavigationSections, libraryNavigationSections, notesNavigationSections } from "../components/app-navigation-sections";
import { getRolePermissionGroups, getRolePermissionPages, permissionPageModel, rolePermissionGroups, rolePermissionPages } from "../pages/role-permission-groups";

const login = (role: "OWNER" | "ADMIN" | "MEMBER") => sessionStorage.setItem("humite-demo-session", JSON.stringify({ id: role, username: role.toLowerCase(), displayName: role, role, mustChangePassword: false }));
beforeEach(() => sessionStorage.clear());
it("keeps owner authority fixed and member NAS/administration ceilings explicit", () => {
  expect(defaultGrants("OWNER")).toHaveLength(permissionCatalog.length);
  expect(defaultGrants("MEMBER")).toContain("reader.annotate");
  expect(defaultGrants("MEMBER")).toContain("library.upload");
  expect(defaultGrants("MEMBER")).not.toContain("library.files");
  expect(defaultGrants("ADMIN")).not.toContain("roles.manage");
  expect(defaultGrants("ADMIN")).not.toContain("settings.recycle.purge");
  expect(defaultGrants("ADMIN")).toContain("settings.updates.view");
  expect(defaultGrants("ADMIN")).toContain("settings.updates.manage");
  expect(defaultGrants("GUEST")).toEqual([
    "library.view",
    "library.query",
    "reader.read",
    "virtual.view",
    "booklists.view",
    "library.details.view",
    "library.search.view",
    "booklists.details.view",
  ]);
  expect(defaultGrants("MEMBER")).not.toContain("settings.updates.view");
  expect(defaultGrants("MEMBER")).not.toContain("settings.updates.manage");
  expect(routePermission("/library/books/book-1/edit")).toBe("library.edit");
  expect(routePermission("/library/uploads/upload-1")).toBe("library.view");
  expect(routePermission("/settings", "#users/roles")).toBe("roles.manage");
  expect(routePermission("/settings", "#system/updates")).toBe("settings.updates.view");
  expect(routePermission("/settings", "#updates")).toBe("settings.updates.view");
  expect(routePermission("/settings", "#system")).toBe("settings.updates.view");
  expect(routePermission("/settings", "#recovery-email")).toBeUndefined();
  expect(routePermission("/settings", "#display-books")).toBeUndefined();
  expect(routePermission("/admin/updates")).toBe("settings.updates.view");
  expect(routePermission("/article-collections/collection-1")).toBe("articles.collections.details.view");
  expect(defaultGrants("MEMBER")).toContain("articles.collections.edit");
  expect(defaultGrants("MEMBER")).not.toContain("articles.edit");
});
it("does not mount private queries through a denied direct page route", () => {
  login("MEMBER"); const mounted = vi.fn();
  function PrivatePage() { mounted(); return <p>受限数据</p>; }
  render(<TestProviders initialPath="/settings#users/roles"><PermissionBoundary><PrivatePage /></PermissionBoundary></TestProviders>);
  expect(screen.getByRole("heading", {level: 1, name: "403"})).toBeInTheDocument(); expect(mounted).not.toHaveBeenCalled();
});

it("blocks MEMBER and view-revoked ADMIN on legacy settings update hashes without mounting child pages", () => {
  const mounted = vi.fn();
  function UpdateProbe() { mounted(); return <p>更新控制台</p>; }

  login("MEMBER");
  const memberView = render(<TestProviders initialPath="/settings#updates"><PermissionBoundary><UpdateProbe /></PermissionBoundary></TestProviders>);
  expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(mounted).not.toHaveBeenCalled();
  memberView.unmount();

  login("ADMIN");
  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({
    revision: 1,
    grants: {
      OWNER: defaultGrants("OWNER"),
      ADMIN: defaultGrants("ADMIN").filter((code) => code !== "settings.updates.view"),
      MEMBER: defaultGrants("MEMBER"),
    },
  }));
  render(<TestProviders initialPath="/settings#system"><PermissionBoundary><UpdateProbe /></PermissionBoundary></TestProviders>);
  expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(mounted).not.toHaveBeenCalled();
});

it("allows settings-capable admins on #system/about even if updates view is revoked, while blocking members", () => {
  const mounted = vi.fn();
  function AboutProbe() { mounted(); return <p>关于面板</p>; }

  login("MEMBER");
  const memberAbout = render(<TestProviders initialPath="/settings#system/about"><PermissionBoundary><AboutProbe /></PermissionBoundary></TestProviders>);
  expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(mounted).not.toHaveBeenCalled();
  memberAbout.unmount();

  const memberAlias = render(<TestProviders initialPath="/settings#about"><PermissionBoundary><AboutProbe /></PermissionBoundary></TestProviders>);
  expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(mounted).not.toHaveBeenCalled();
  memberAlias.unmount();

  login("ADMIN");
  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({
    revision: 1,
    grants: {
      OWNER: defaultGrants("OWNER"),
      ADMIN: defaultGrants("ADMIN").filter((code) => code !== "settings.updates.view"),
      MEMBER: defaultGrants("MEMBER"),
    },
  }));
  render(<TestProviders initialPath="/settings#system/about"><PermissionBoundary><AboutProbe /></PermissionBoundary></TestProviders>);
  expect(screen.getByText("关于面板")).toBeInTheDocument();
  expect(mounted).toHaveBeenCalledOnce();
});
it("removes revoked page links and denies a bookmarked page", () => {
  login("MEMBER");
  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({ revision: 1, grants: { OWNER: defaultGrants("OWNER"), ADMIN: defaultGrants("ADMIN"), MEMBER: defaultGrants("MEMBER").filter(p => !["articles.view", "articles.read", "articles.collections.view", "articles.collections.details.view"].includes(p)) } }));
  render(<TestProviders initialPath="/articles"><AppShell><p>文章数据</p></AppShell></TestProviders>);
  expect(screen.queryByRole("link", { name: "文章" })).not.toBeInTheDocument();
  expect(screen.queryByText("文章数据")).not.toBeInTheDocument(); expect(screen.getByRole("heading", {level: 1, name: "403"})).toBeInTheDocument();
});
it("keeps the discover link available and hides articles when only the collections page is granted", () => {
  login("MEMBER");
  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({ revision: 1, grants: {
    OWNER: defaultGrants("OWNER"), ADMIN: defaultGrants("ADMIN"),
    MEMBER: defaultGrants("MEMBER").filter(permission => permission !== "articles.view"),
  } }));
  render(<TestProviders initialPath="/article-collections"><AppShell><p>合集数据</p></AppShell></TestProviders>);
  expect(screen.getByText("合集数据")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "文章" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "发现" })).toHaveAttribute("href", "/discover");
  expect(screen.getByRole("link", { name: "发现" })).toHaveAttribute("aria-current", "page");
});

it("gates /discover by booklists.view or articles.collections.view for signed-in members and allows anonymous access", () => {
  const { unmount: unmountAnon } = render(
    <TestProviders initialPath="/discover"><PermissionBoundary><p>公开发现</p></PermissionBoundary></TestProviders>,
  );
  expect(screen.getByText("公开发现")).toBeInTheDocument();
  unmountAnon();

  login("MEMBER");
  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({ revision: 1, grants: {
    OWNER: defaultGrants("OWNER"), ADMIN: defaultGrants("ADMIN"),
    MEMBER: defaultGrants("MEMBER").filter(permission => permission !== "booklists.view" && permission !== "articles.collections.view"),
  } }));
  const { unmount: unmountDenied } = render(
    <TestProviders initialPath="/discover"><PermissionBoundary><p>受限发现</p></PermissionBoundary></TestProviders>,
  );
  expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
  expect(screen.queryByText("受限发现")).not.toBeInTheDocument();
  unmountDenied();

  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({ revision: 2, grants: {
    OWNER: defaultGrants("OWNER"), ADMIN: defaultGrants("ADMIN"),
    MEMBER: defaultGrants("MEMBER").filter(permission => permission !== "booklists.view"),
  } }));
  render(<TestProviders initialPath="/discover"><PermissionBoundary><p>合集发现</p></PermissionBoundary></TestProviders>);
  expect(screen.getByText("合集发现")).toBeInTheDocument();
});
it("allows a page while separately denying its write action", () => {
  login("ADMIN"); sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({ revision: 1, grants: { OWNER: defaultGrants("OWNER"), ADMIN: defaultGrants("ADMIN").filter(p => p !== "knowledge.generate"), MEMBER: defaultGrants("MEMBER") } }));
  function Probe() { const { can } = usePermissions(); return <><p>{String(can("knowledge.view"))}</p>{can("knowledge.generate") && <button>分析书籍</button>}</>; }
  render(<TestProviders initialPath="/knowledge-graph"><PermissionBoundary><Probe /></PermissionBoundary></TestProviders>);
  expect(screen.getByText("true")).toBeInTheDocument(); expect(screen.queryByRole("button", { name: "分析书籍" })).not.toBeInTheDocument();
});
it("gates /library and /articles dynamically for guests, showing 401 AUTHENTICATION_REQUIRED when unchecked", () => {
  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({
    revision: 1,
    grants: {
      OWNER: defaultGrants("OWNER"),
      ADMIN: defaultGrants("ADMIN"),
      MEMBER: defaultGrants("MEMBER"),
      GUEST: ["library.view", "library.query", "articles.view", "articles.read"],
    },
  }));
  const guestView = render(
    <TestProviders initialPath="/articles"><AppShell><p>公开文章</p></AppShell></TestProviders>,
  );
  expect(screen.getByText("公开文章")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "文章" })).toBeInTheDocument();
  guestView.unmount();

  sessionStorage.setItem("humite-demo-role-permissions", JSON.stringify({
    revision: 2,
    grants: {
      OWNER: defaultGrants("OWNER"),
      ADMIN: defaultGrants("ADMIN"),
      MEMBER: defaultGrants("MEMBER"),
      GUEST: [],
    },
  }));
  const mounted = vi.fn();
  function BlockedGuestPage() { mounted(); return <p>受限首页</p>; }
  render(<TestProviders initialPath="/library"><AppShell><BlockedGuestPage /></AppShell></TestProviders>);
  expect(mounted).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { level: 1, name: "401" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "登录" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "发现" })).not.toBeInTheDocument();
});

it("allows unrestricted role toggling and recursively updates dependent page/action grants in the tree editor", async () => {
  login("OWNER"); render(<TestProviders><RolePermissionsPage /></TestProviders>);
  const libraryRow = (await screen.findByText("全部藏书", { exact: true })).closest("tr")!;
  const library = within(libraryRow).getByRole("checkbox", { name: "管理员 · 全部藏书" });
  expect(within(libraryRow).queryByRole("checkbox", { name: "站点所有者 · 全部藏书" })).not.toBeInTheDocument();
  expect(screen.queryByText(/先选择页面，再配置访问与操作权限/)).not.toBeInTheDocument();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

  const expandLibrary = libraryRow.querySelector<HTMLButtonElement>("button.ant-table-row-expand-icon")!;
  fireEvent.click(expandLibrary);
  const updateRow = screen.getByText("更新", { exact: true }).closest("tr")!;
  const memberUpdate = within(updateRow).getByRole("checkbox", { name: "成员 · 全部藏书 · 更新" });
  expect(memberUpdate).toBeEnabled();
  const uploadRow = screen.getByText("上传", { exact: true }).closest("tr")!;
  const memberUpload = within(uploadRow).getByRole("checkbox", { name: "成员 · 全部藏书 · 上传" });
  expect(memberUpload).toBeEnabled();
  expect(memberUpload).toBeChecked();
  fireEvent.click(memberUpload);
  expect(memberUpload).not.toBeChecked();

  const graphRow = screen.getByText("知识图谱", { exact: true }).closest("tr")!;
  fireEvent.click(graphRow.querySelector<HTMLButtonElement>("button.ant-table-row-expand-icon")!);
  fireEvent.click(library);
  expect(within(graphRow).getByRole("checkbox", { name: "管理员 · 知识图谱" })).not.toBeChecked();
  const generateRow = screen.getByText("生成知识图谱", { exact: true }).closest("tr")!;
  const generateCheckbox = within(generateRow).getByRole("checkbox", { name: "管理员 · 知识图谱 · 生成知识图谱" });
  expect(generateCheckbox).not.toBeChecked();
  fireEvent.click(generateCheckbox);
  expect(within(libraryRow).getByRole("checkbox", { name: "管理员 · 全部藏书" })).toBeChecked();
  expect(within(uploadRow).getByRole("checkbox", { name: "管理员 · 全部藏书 · 上传" })).not.toBeChecked();

  // Draft edits never save until the explicit confirmation action.
  expect((await rolePermissionApi.policy()).revision).toBe(0);
  const resetButton = screen.getByRole("button", { name: "恢复默认设置" });
  expect(resetButton.parentElement).toHaveClass("bk-role-permissions-actions");
  fireEvent.click(resetButton);
  expect((await rolePermissionApi.policy()).revision).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存权限" })).toBeDisabled());
});

it("keeps every catalog group reachable once with enabled checkboxes across ADMIN, MEMBER, and GUEST", async () => {
  expect(new Set(rolePermissionPages.map(page => page.value)).size).toBe(rolePermissionPages.length);
  expect([...new Set(permissionCatalog.map(permission => permission.group))].every(group => rolePermissionPages.some(page => page.permissionGroup === group))).toBe(true);
  login("OWNER"); render(<TestProviders><RolePermissionsPage /></TestProviders>);
  await screen.findByText("全部藏书", { exact: true });
  const usersGroupRow = screen.getByText("用户权限", { exact: true }).closest("tr")!;
  fireEvent.click(usersGroupRow.querySelector<HTMLButtonElement>("button.ant-table-row-expand-icon")!);
  const rolesRow = screen.getByText("角色权限", { exact: true }).closest("tr")!;
  expect(screen.queryByText("创建成员账户", { exact: true })).not.toBeInTheDocument();
  expect(within(rolesRow).getByRole("checkbox", { name: "管理员 · 角色权限" })).toBeEnabled();
  expect(within(rolesRow).getByRole("checkbox", { name: "成员 · 角色权限" })).toBeEnabled();
  expect(within(rolesRow).getByRole("checkbox", { name: "访客 · 角色权限" })).toBeEnabled();
  expect(rolePermissionPages.find(page => page.route === "/library")?.value).not.toBe(rolePermissionPages.find(page => page.route === "/library/overview")?.value);
});

it("mirrors AppShell route hierarchy and keeps repeated permission groups on unique route leaves", () => {
  const pages = new Map(rolePermissionPages.map(page => [page.route, page]));
  expect(pages.get("/library")).toMatchObject({ title: "全部藏书", permissionGroup: "藏书楼" });
  expect(pages.get("/library/overview")).toMatchObject({ title: "书库概览", permissionGroup: "藏书楼" });
  expect(pages.get("/reader/:bookId")).toMatchObject({ title: "阅读器", permissionGroup: "阅读器" });
  expect(pages.get("/booklists")).toMatchObject({ title: "书单", permissionGroup: "书单" });
  expect(pages.get("/knowledge-graph")).toMatchObject({ title: "知识图谱", permissionGroup: "知识图谱" });
  expect(pages.get("/virtual-library")).toMatchObject({ title: "3D 书库", permissionGroup: "3D 书库" });
  expect(pages.get("/articles")).toMatchObject({ title: "文章", permissionGroup: "文章" });
  expect(pages.get("/article-collections")).toMatchObject({ title: "合集", permissionGroup: "文章" });
  expect(pages.get("/annotations/books")).toMatchObject({ title: "书籍笔记", permissionGroup: "阅读笔记" });
  expect(pages.get("/annotations/articles")).toMatchObject({ title: "文章笔记", permissionGroup: "阅读笔记" });
  expect(pages.get("/vault")).toMatchObject({ title: "加密书库", permissionGroup: "加密书库" });
  expect(routePermission("/library")).toBe("library.view");
  expect(routePermission("/library/books/book-1")).toBe("library.details.view");
  expect(routePermission("/search")).toBe("library.search.view");
  expect(routePermission("/reader/book-1")).toBe("reader.read");
  expect(routePermission("/booklists")).toBe("booklists.view");
  expect(routePermission("/booklists/list-1")).toBe("booklists.details.view");
  expect(routePermission("/knowledge-graph")).toBe("knowledge.view");
  expect(routePermission("/virtual-library")).toBe("virtual.view");
  expect(routePermission("/articles")).toBe("articles.view");
  expect(routePermission("/articles/article-1")).toBe("articles.read");
  expect(routePermission("/article-collections")).toBe("articles.collections.view");
  expect(routePermission("/annotations/books")).toBe("notes.books.view");
  expect(routePermission("/annotations/articles")).toBe("notes.articles.view");
  expect(routePermission("/annotations/posts/book/post-1")).toBe("notes.posts.view");
  expect(routePermission("/annotations")).toBe("notes.view");
  expect(routePermission("/settings", "#services/metadata")).toBe("settings.metadata.view");
  expect(routePermission("/vault")).toBe("vault.use");
  expect(rolePermissionGroups.map(group => group.title)).toEqual(["藏书楼", "发现", "搜索", "文章", "阅读笔记", "加密书库", "管理设置"]);
  expect(rolePermissionGroups[0].children?.map(child => child.title)).toEqual(["全部藏书", "书库概览", "书籍详情", "知识图谱", "3D 书库"]);
  expect(rolePermissionGroups[0].children?.[2].children?.map(child => child.title)).toEqual(["阅读器"]);
  expect(rolePermissionGroups[0].children?.slice(1, 2).map(({ title, route }) => ({ title, route }))).toEqual([
    { title: libraryNavigationSections[0].label, route: libraryNavigationSections[0].path },
  ]);
  expect(rolePermissionGroups[0].children?.slice(3).map(({ title, route }) => ({ title, route }))).toEqual(
    libraryNavigationSections.slice(1).map(({ label: title, path: route }) => ({ title, route })),
  );
  expect(rolePermissionGroups[1].children?.map(child => child.title)).toEqual(["书单", "合集"]);
  expect(rolePermissionGroups[1].children?.[0].children?.map(child => child.title)).toEqual(["书单详情"]);
  expect(rolePermissionGroups[1].children?.[1].children?.map(child => child.title)).toEqual(["合集详情"]);
  expect(rolePermissionPages.some(page => ["/library/books/:bookId/edit", "/library/uploads/:uploadId", "/categories", "/categories/:categoryId", "/library/all"].includes(page.route ?? ""))).toBe(false);
  expect(rolePermissionGroups[3]).toMatchObject({ title: "文章", route: "/articles" });
  expect(rolePermissionGroups[3].children?.map(child => child.title)).toEqual(["文章阅读"]);
  expect(rolePermissionGroups[4]).toMatchObject({ title: "阅读笔记", route: "/annotations" });
  expect(rolePermissionGroups[4].children?.map(child => child.title)).toEqual(["书籍笔记", "文章笔记", "随笔详情"]);
  expect(rolePermissionGroups[5]).toMatchObject({ title: "加密书库", route: "/vault" });
  expect(rolePermissionGroups[5].children).toBeUndefined();
  expect(articlesNavigationSections).toEqual([]);
  expect(rolePermissionGroups[4].children?.slice(0, 2).map(({ title, route }) => ({ title, route }))).toEqual(
    notesNavigationSections.map(({ label: title, path: route }) => ({ title, route })),
  );
  expect(rolePermissionGroups.find(group => group.value === "settings")?.children?.map(group => group.title)).toEqual(["馆藏文件", "用户权限", "登录安全", "网站阅读", "外部服务", "系统更新"]);
  const libraryOperations = permissionPageModel(rolePermissionPages.find(page => page.route === "/library")!).operations;
  expect(libraryOperations.map(operation => operation.label)).toEqual(["上传", "下载", "更新", "查询", "删除"]);
  expect(new Set(libraryOperations.flatMap(operation => operation.codes)).size).toBeGreaterThan(5);
});

it("resolves stable groupKeys and bilingual permission trees without relying on Chinese group labels", () => {
  expect(permissionGroupKey({ code: "library.view", groupKey: "library" })).toBe("library");
  expect(permissionGroupKey({ code: "settings.metadata.view" })).toBe("settingsAi");
  expect(permissionGroupKey({ code: "settings.updates.manage" })).toBe("settingsUpdates");

  const enGroups = getRolePermissionGroups("en");
  const enPages = getRolePermissionPages("en");
  expect(enGroups.map(group => group.title)).toEqual([
    "Library", "Discover", "Search", "Articles", "Reading Notes", "Vault", "Settings",
  ]);
  expect(enPages.map(page => page.route)).toEqual(rolePermissionPages.map(page => page.route));

  const enLibraryModel = permissionPageModel(enPages.find(page => page.route === "/library")!, "en");
  expect(enLibraryModel.accessCodes).toEqual(["library.view"]);
  expect(enLibraryModel.operations.map(operation => operation.label)).toEqual(["Upload", "Download", "Update", "Search", "Delete"]);
});
