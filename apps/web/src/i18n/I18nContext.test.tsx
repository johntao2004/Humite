import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { api, DEFAULT_SITE_SETTINGS } from "../api/client";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { getActiveLocale, setActiveLocale } from "./active-locale";
import { I18nProvider, useI18n } from "./I18nContext";
import { GUEST_LANGUAGE_STORAGE_KEY } from "./locale-resolution";

function Probe() {
  const { locale, source, hasProvider, t, setLanguage, setGuestLocale } = useI18n();
  return (
    <div>
      <output data-testid="locale">{locale}</output>
      <output data-testid="source">{source}</output>
      <output data-testid="has-provider">{String(hasProvider)}</output>
      <output data-testid="label">{t("common.refresh")}</output>
      <button onClick={() => void setLanguage("en")}>switch-en</button>
      <button onClick={() => void setLanguage(null)}>switch-auto</button>
      <button onClick={() => setGuestLocale("en")}>guest-en</button>
    </div>
  );
}

describe("I18nContext", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setActiveLocale("zh-CN");
    document.documentElement.lang = "zh-CN";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("provides safe defaults outside I18nProvider and renders safely without AuthProvider or QueryClientProvider", () => {
    const bare = render(<Probe />);
    expect(screen.getByTestId("has-provider")).toHaveTextContent("false");
    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(screen.getByTestId("label")).toHaveTextContent("刷新");
    bare.unmount();

    render(
      <I18nProvider browserLanguagesOverride={["en-US"]}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId("has-provider")).toHaveTextContent("true");
    expect(screen.getByTestId("locale")).toHaveTextContent("en");
    expect(screen.getByTestId("source")).toHaveTextContent("browser");
    expect(screen.getByTestId("label")).toHaveTextContent("Refresh");
    expect(document.documentElement.lang).toBe("en");
    expect(dayjs.locale()).toBe("en");
    expect(getActiveLocale()).toBe("en");
  });

  it("reacts to site default language when browser language is unsupported", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.spyOn(api, "siteSettings").mockResolvedValue({ ...DEFAULT_SITE_SETTINGS, defaultLanguage: "en" });

    render(
      <QueryClientProvider client={client}>
        <I18nProvider browserLanguagesOverride={["fr-FR"]}>
          <Probe />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("locale")).toHaveTextContent("en"));
    expect(screen.getByTestId("source")).toHaveTextContent("site");
    expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull();
  });

  it("supports guest language switching and cross-tab storage synchronization", () => {
    render(
      <I18nProvider browserLanguagesOverride={["zh-CN"]}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "guest-en" }));
    expect(screen.getByTestId("locale")).toHaveTextContent("en");
    expect(screen.getByTestId("source")).toHaveTextContent("guest");
    expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBe("en");

    localStorage.removeItem(GUEST_LANGUAGE_STORAGE_KEY);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: GUEST_LANGUAGE_STORAGE_KEY }));
    });
    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(screen.getByTestId("source")).toHaveTextContent("browser");
  });

  it("clears stale guest preference when authenticated user has explicit preferredLanguage and persists user changes", async () => {
    localStorage.setItem(GUEST_LANGUAGE_STORAGE_KEY, "en");
    sessionStorage.setItem("humite-demo-session", JSON.stringify({
      id: "user-owner",
      username: "owner",
      displayName: "林",
      role: "OWNER",
      mustChangePassword: false,
      preferredLanguage: "zh-CN",
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["site-settings"], { ...DEFAULT_SITE_SETTINGS, defaultLanguage: "zh-CN" });

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AuthProvider>
            <I18nProvider browserLanguagesOverride={["zh-CN"]}>
              <Probe />
            </I18nProvider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(screen.getByTestId("source")).toHaveTextContent("user");
    await waitFor(() => expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "switch-en" }));
    await waitFor(() => expect(screen.getByTestId("locale")).toHaveTextContent("en"));
    expect(screen.getByTestId("source")).toHaveTextContent("user");

    fireEvent.click(screen.getByRole("button", { name: "switch-auto" }));
    await waitFor(() => expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN"));
    expect(screen.getByTestId("source")).toHaveTextContent("browser");
  });

  it("clears humite-guest-language on login even when user.preferredLanguage is null so guest override does not resurface on logout", async () => {
    localStorage.setItem(GUEST_LANGUAGE_STORAGE_KEY, "en");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["site-settings"], { ...DEFAULT_SITE_SETTINGS, defaultLanguage: "zh-CN" });
    vi.spyOn(api, "login").mockResolvedValue({
      id: "user-owner",
      username: "owner",
      displayName: "林",
      role: "OWNER",
      mustChangePassword: false,
      preferredLanguage: null,
    });
    vi.spyOn(api, "logout").mockResolvedValue(undefined);

    function AuthLocaleProbe() {
      const { login, logout, user } = useAuth();
      return (
        <div>
          <Probe />
          <output data-testid="user-id">{user?.id ?? "guest"}</output>
          <button onClick={() => void login("owner", "pw")}>do-login</button>
          <button onClick={() => void logout()}>do-logout</button>
        </div>
      );
    }

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AuthProvider>
            <I18nProvider browserLanguagesOverride={["zh-CN"]}>
              <AuthLocaleProbe />
            </I18nProvider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("locale")).toHaveTextContent("en");
    expect(screen.getByTestId("source")).toHaveTextContent("guest");

    fireEvent.click(screen.getByRole("button", { name: "do-login" }));
    await waitFor(() => expect(screen.getByTestId("user-id")).toHaveTextContent("user-owner"));
    await waitFor(() => expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull());
    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(screen.getByTestId("source")).toHaveTextContent("browser");

    fireEvent.click(screen.getByRole("button", { name: "do-logout" }));
    await waitFor(() => expect(screen.getByTestId("user-id")).toHaveTextContent("guest"));
    expect(localStorage.getItem(GUEST_LANGUAGE_STORAGE_KEY)).toBeNull();
    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(screen.getByTestId("source")).toHaveTextContent("browser");
  });
});
