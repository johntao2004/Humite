import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import packageJson from "../../package.json";
import { api, DEFAULT_SITE_SETTINGS } from "../api/client";
import { TestProviders } from "../test/TestProviders";
import { SystemAboutPage } from "./SystemAboutPage";

const expectedExternalLinks = [
  "https://github.com/johntao2004",
  "https://github.com/johntao2004/Humite",
  "https://github.com/johntao2004/Humite/issues",
  "https://github.com/johntao2004/Humite/blob/main/LICENSE",
  "https://github.com/johntao2004/Humite/blob/main/apps/web/public/fonts/FONT_SOURCES.md",
];

describe("SystemAboutPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Chinese project metadata, copyright, MIT license, and safe GitHub links", async () => {
    vi.spyOn(api, "siteSettings").mockResolvedValue({
      ...DEFAULT_SITE_SETTINGS,
      copyright: "",
      contactEmail: "",
    });

    render(
      <TestProviders locale="zh-CN">
        <SystemAboutPage />
      </TestProviders>,
    );

    expect(await screen.findByText("关于 Humite")).toBeInTheDocument();
    expect(screen.getByText("Humite · 书林")).toBeInTheDocument();
    expect(screen.getByText(`v${packageJson.version}`)).toBeInTheDocument();
    expect(screen.getByText("MIT License")).toBeInTheDocument();
    expect(screen.getByText("Copyright © 2026 John Tao")).toBeInTheDocument();
    expect(screen.queryByText("站点公开联系邮箱")).not.toBeInTheDocument();
    expect(screen.queryByText("当前站点版权说明")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "访问 GitHub 仓库" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "查看发行版本" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "查看三维书楼第三方声明" })).not.toBeInTheDocument();

    const links = screen.getAllByRole("link");
    const hrefs = links.map((link) => link.getAttribute("href"));
    for (const url of expectedExternalLinks) {
      expect(hrefs).toContain(url);
    }
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer noopener");
    }
  });

  it("renders English copy and displays configured site contactEmail and copyright", async () => {
    vi.spyOn(api, "siteSettings").mockResolvedValue({
      ...DEFAULT_SITE_SETTINGS,
      copyright: "© 2026 Family Library",
      contactEmail: "admin@example.com",
    });

    render(
      <TestProviders locale="en">
        <SystemAboutPage />
      </TestProviders>,
    );

    expect(await screen.findByText("About Humite")).toBeInTheDocument();
    expect(screen.getByText("Repository & Contact")).toBeInTheDocument();
    expect(screen.getByText("Copyright & Third-Party Notices")).toBeInTheDocument();
    expect(await screen.findByText("© 2026 Family Library")).toBeInTheDocument();

    const emailLink = screen.getByRole("link", { name: "Send Email" });
    expect(emailLink).toHaveAttribute("href", "mailto:admin@example.com");
    expect(emailLink).not.toHaveAttribute("target", "_blank");

    const externalLinks = screen
      .getAllByRole("link")
      .filter((link) => link !== emailLink);
    const hrefs = externalLinks.map((link) => link.getAttribute("href"));
    for (const url of expectedExternalLinks) {
      expect(hrefs).toContain(url);
    }
    for (const link of externalLinks) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer noopener");
    }
  });
});
