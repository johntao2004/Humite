import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TestProviders } from "../test/TestProviders";
import { ReleaseNotesMarkdown } from "./ReleaseNotesMarkdown";

describe("ReleaseNotesMarkdown", () => {
  it("renders GFM markdown and localized task checkboxes safely", () => {
    const markdown = [
      "## Release Highlights",
      "",
      "- [x] Verify SemVer parser",
      "- [ ] Enable auto-check",
      "",
      "```ts",
      "const version = '1.2.0';",
      "```",
      "",
      "See [release notes](https://github.com/johntao2004/Humite/releases/tag/v1.2.0) or [jump](#changes).",
    ].join("\n");

    const { container, unmount } = render(
      <TestProviders locale="zh-CN">
        <ReleaseNotesMarkdown markdown={markdown} />
      </TestProviders>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Release Highlights" })).toBeInTheDocument();
    expect(screen.getByLabelText("已完成")).toBeInTheDocument();
    expect(screen.getByLabelText("未完成")).toBeInTheDocument();
    expect(container.querySelector("pre code")).toBeInTheDocument();

    const externalLink = screen.getByRole("link", { name: "release notes" });
    expect(externalLink).toHaveAttribute("href", "https://github.com/johntao2004/Humite/releases/tag/v1.2.0");
    expect(externalLink).toHaveAttribute("target", "_blank");
    expect(externalLink).toHaveAttribute("rel", "noreferrer noopener");

    const anchorLink = screen.getByRole("link", { name: "jump" });
    expect(anchorLink).toHaveAttribute("href", "#changes");
    expect(anchorLink).not.toHaveAttribute("target");
    unmount();

    render(
      <TestProviders locale="en">
        <ReleaseNotesMarkdown markdown="- [x] Ready" />
      </TestProviders>,
    );
    expect(screen.getByLabelText("Completed")).toBeInTheDocument();
  });

  it("strips dangerous XSS tags, event handlers, javascript URLs, and remote images", () => {
    const hostile = [
      '<script>window.__xss = true;</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<form action="/steal"><input name="x" /></form>',
      '<style>body { display: none; }</style>',
      '<svg onload="alert(1)"><circle r="10"></circle></svg>',
      '<details open ontoggle="alert(1)"><summary>Summary</summary>Detail</details>',
      '<math><mtext><table><mglyph><style><!--</style><img src=x onerror=alert(1)>--></mglyph></table></mtext></math>',
      '<a href="javascript:alert(1)" onclick="alert(1)" style="color:red" data-evil="1">Click me</a>',
      '<a href="data:text/html,<script>alert(1)</script>">Data Link</a>',
      '<a href="vbscript:msgbox(1)">VB Link</a>',
      '<img src="https://cdn.example.com/a.png" srcset="https://evil.example/b.png 2x" data-track="1" alt="WithSrcset" />',
      "![Screenshot](https://cdn.example.com/shot.png)",
      "![Unsafe](http://insecure.example.com/shot.png)",
    ].join("\n\n");

    const { container } = render(
      <TestProviders>
        <ReleaseNotesMarkdown markdown={hostile} />
      </TestProviders>,
    );

    expect(container.querySelector("script, iframe, form, input, style, img, svg, math")).toBeNull();
    expect(container.querySelector("[onload], [onerror], [ontoggle], [onclick], [srcset], [data-evil], [data-track]")).toBeNull();
    expect(screen.getByText("Click me")).not.toHaveAttribute("href");
    expect(screen.getByText("Click me")).not.toHaveAttribute("onclick");
    expect(screen.getByText("Click me")).not.toHaveAttribute("style");
    expect(screen.getByText("Click me")).not.toHaveAttribute("data-evil");
    expect(screen.getByText("Data Link")).not.toHaveAttribute("href");
    expect(screen.getByText("VB Link")).not.toHaveAttribute("href");

    const safeImageLink = screen.getByRole("link", { name: "Screenshot" });
    expect(safeImageLink).toHaveAttribute("href", "https://cdn.example.com/shot.png");
    expect(safeImageLink).toHaveAttribute("target", "_blank");
    expect(safeImageLink).toHaveAttribute("rel", "noreferrer noopener");

    expect(screen.getByText("Unsafe")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Unsafe" })).not.toBeInTheDocument();
  });

  it("renders empty fallback text when markdown is blank", () => {
    render(
      <TestProviders locale="en">
        <ReleaseNotesMarkdown markdown="   " />
      </TestProviders>,
    );
    expect(screen.getByText("No release notes were provided for this release.")).toBeInTheDocument();
  });

  it("localizes task-list checkbox labels via active locale when labels are omitted", () => {
    const { container } = render(
      <TestProviders locale="en">
        <ReleaseNotesMarkdown markdown={"- [x] Ready\n- [ ] Pending"} />
      </TestProviders>,
    );
    expect(container.querySelector('[aria-label="Completed"]')?.textContent).toBe("☑");
    expect(container.querySelector('[aria-label="Not completed"]')?.textContent).toBe("☐");
  });
});
