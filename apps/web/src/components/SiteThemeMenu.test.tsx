import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { SiteThemeMenu } from "./SiteThemeMenu";

describe("SiteThemeMenu", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders Chinese theme labels and switches themes in zh-CN", async () => {
    render(
      <TestProviders locale="zh-CN">
        <SiteThemeMenu />
      </TestProviders>,
    );

    const trigger = screen.getByRole("button", { name: "切换全站主题" });
    expect(trigger).toHaveAttribute("title", "跟随系统 · 纸张");

    fireEvent.click(trigger);
    expect(await screen.findByRole("menuitem", { name: "跟随系统" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "纸张" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "明亮" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "夜间" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "夜间" }));
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-humite-theme", "night");
      expect(trigger).toHaveAttribute("title", "夜间");
    });
  });

  it("renders English theme labels and switches themes in en", async () => {
    render(
      <TestProviders locale="en">
        <SiteThemeMenu />
      </TestProviders>,
    );

    const trigger = screen.getByRole("button", { name: "Switch site theme" });
    expect(trigger).toHaveAttribute("title", "Follow system · Paper");

    fireEvent.click(trigger);
    expect(await screen.findByRole("menuitem", { name: "Follow system" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Paper" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Bright" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Night" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "Bright" }));
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-humite-theme", "white");
      expect(trigger).toHaveAttribute("title", "Bright");
    });

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Follow system" }));
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-humite-theme", "paper");
      expect(trigger).toHaveAttribute("title", "Follow system · Paper");
    });
  });
});
