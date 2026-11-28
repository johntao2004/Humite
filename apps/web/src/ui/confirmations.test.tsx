import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ConfigProvider from "antd/es/config-provider";
import antdTheme from "antd/es/theme";
import zhCN from "antd/locale/zh_CN";
import { vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider, useI18n } from "../i18n/I18nContext";
import { HumiteThemeProvider } from "../theme/HumiteThemeProvider";
import { humiteThemeOptions, createAntdTheme } from "../theme/theme";
import type { ReaderTheme } from "../components/readers/reader-fonts";
import { ConfirmationProvider, useConfirmation } from "./confirmations";

function ThemeSample({ label = "确认框主题" }: { label?: string }) {
  const { token } = antdTheme.useToken();
  return <output aria-label={label}>{JSON.stringify({ primary: token.colorPrimary, surface: token.colorBgElevated, radius: token.borderRadius })}</output>;
}

function Trigger({ onOk }: { onOk: () => void }) {
  const modal = useConfirmation();
  return <button onClick={() => modal.confirm({ title: "删除确认", content: <ThemeSample />, okText: "删除", okButtonProps: { danger: true }, onOk })}>打开确认框</button>;
}

function view(mode: ReaderTheme, onOk: () => void) {
  const theme = createAntdTheme(mode);
  return <ConfigProvider locale={zhCN} theme={{ ...theme, token: { ...theme.token, motion: false } }}>
    <ThemeSample label="页面主题" />
    <ConfirmationProvider><Trigger onOk={onOk} /></ConfirmationProvider>
  </ConfigProvider>;
}

describe("theme-bound confirmations", () => {
  it.each(["PAPER", "WHITE", "NIGHT"] as const)("inherits %s colors, geometry and locale without executing on cancel", async mode => {
    const onOk = vi.fn();
    render(view(mode, onOk));
    fireEvent.click(screen.getByRole("button", { name: "打开确认框" }));
    const sample = await screen.findByLabelText("确认框主题");
    const { primary, surface, radius } = JSON.parse(sample.textContent!);
    expect(primary).toBe(JSON.parse(screen.getByLabelText("页面主题").textContent!).primary);
    expect(surface.toLowerCase()).toBe(humiteThemeOptions[mode].colors.surfaceCard.toLowerCase());
    expect(radius).toBe(createAntdTheme(mode).token.borderRadius);
    expect(screen.getByRole("button", { name: /删\s*除/ })).toHaveClass("ant-btn-dangerous");
    fireEvent.click(screen.getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(screen.queryByLabelText("确认框主题")).not.toBeInTheDocument());
    expect(onOk).not.toHaveBeenCalled();
  });

  it("updates an open confirmation when the shared theme changes", async () => {
    const onOk = vi.fn();
    const { rerender } = render(view("PAPER", onOk));
    fireEvent.click(screen.getByRole("button", { name: "打开确认框" }));
    await screen.findByLabelText("确认框主题");
    rerender(view("NIGHT", onOk));
    await waitFor(() => expect(JSON.parse(screen.getByLabelText("确认框主题").textContent!).surface.toLowerCase())
      .toBe(humiteThemeOptions.NIGHT.colors.surfaceCard.toLowerCase()));
    fireEvent.click(screen.getByRole("button", { name: /取\s*消/ }));
    expect(onOk).not.toHaveBeenCalled();
  });

  it("unmounts closed confirmation portals without motion:false and updates open confirmations on live locale switch", async () => {
    let resolveInFlight!: () => void;
    const inFlightOnOk = vi.fn(() => new Promise<void>(resolve => {
      resolveInFlight = resolve;
    }));

    function LiveProbe() {
      const modal = useConfirmation();
      const { t, setGuestLocale } = useI18n();
      return (
        <>
          <button type="button" onClick={() => setGuestLocale("en")}>programmatic-en</button>
          <button type="button" onClick={() => setGuestLocale("zh-CN")}>programmatic-zh</button>
          <button
            type="button"
            onClick={() =>
              modal.confirm({
                title: t("common.retry"),
                content: t("common.retrying"),
                okText: t("common.retry"),
                cancelText: t("common.cancel"),
              })
            }
          >
            open-static
          </button>
          <button
            type="button"
            onClick={() =>
              modal.confirm(({ t: liveT }) => ({
                title: liveT("settings.updates.release.confirmTitle", { version: "1.2.0" }),
                content: liveT("settings.updates.release.confirmContent"),
                okText: liveT("settings.updates.release.confirmOk"),
                cancelText: liveT("settings.updates.release.confirmCancel"),
                onOk: inFlightOnOk,
              }))
            }
          >
            open-builder
          </button>
        </>
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    localStorage.clear();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <I18nProvider browserLanguagesOverride={["zh-CN"]}>
            <HumiteThemeProvider>
              <LiveProbe />
            </HumiteThemeProvider>
          </I18nProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 1. Open static dialog, cancel without motion:false -> portal must be completely unmounted
    fireEvent.click(screen.getByRole("button", { name: "open-static" }));
    const staticDialog = await screen.findByRole("dialog");
    expect(within(staticDialog).getByText("正在重试…")).toBeInTheDocument();
    fireEvent.click(within(staticDialog).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(document.body.querySelectorAll(".ant-modal-root")).toHaveLength(0));

    // 2. Open builder dialog with interpolated params and trigger in-flight async onOk, then switch locale live (zh-CN -> en -> zh-CN)
    fireEvent.click(screen.getByRole("button", { name: "open-builder" }));
    const builderDialog = await screen.findByRole("dialog");
    expect(within(builderDialog).getAllByText("确认升级到 1.2.0？").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(within(builderDialog).getByRole("button", { name: "开始升级" }));
    expect(inFlightOnOk).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "programmatic-en" }));
    await waitFor(() => {
      expect(within(builderDialog).getAllByText("Upgrade to 1.2.0?").length).toBeGreaterThanOrEqual(1);
      expect(within(builderDialog).getByRole("button", { name: /Start Upgrade/ })).toBeInTheDocument();
      expect(builderDialog.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    });

    fireEvent.click(screen.getByRole("button", { name: "programmatic-zh" }));
    await waitFor(() => {
      expect(within(builderDialog).getAllByText("确认升级到 1.2.0？").length).toBeGreaterThanOrEqual(1);
      expect(within(builderDialog).getByRole("button", { name: /开始升级/ })).toBeInTheDocument();
    });

    await act(async () => {
      resolveInFlight();
    });
    await waitFor(() => expect(document.body.querySelectorAll(".ant-modal-root")).toHaveLength(0));
    localStorage.clear();
  });
});
