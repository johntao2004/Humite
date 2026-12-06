import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ArrowBackRounded,
  BookmarkBorderRounded,
  FormatListBulletedRounded,
  NotesOutlined,
  PublicOutlined,
  SearchRounded,
  SettingsBrightnessOutlined,
} from "./icons";

describe("icon optical normalization", () => {
  it("normalizes oversized edge-to-edge glyphs and compact arrows to a shared optical scale", () => {
    const { container } = render(
      <>
        <ArrowBackRounded />
        <FormatListBulletedRounded />
        <BookmarkBorderRounded />
        <SettingsBrightnessOutlined />
        <NotesOutlined />
        <PublicOutlined />
        <SearchRounded />
      </>,
    );

    const icons = Array.from(container.querySelectorAll<HTMLElement>(".bk-icon"));
    expect(icons).toHaveLength(7);

    // Compact arrow and list glyphs are gently scaled up while edge-bleed boxes are scaled down.
    expect(icons[0]).toHaveAttribute("data-optical-scale", "1.08");
    expect(icons[1]).toHaveAttribute("data-optical-scale", "1.04");
    expect(icons[2]).toHaveAttribute("data-optical-scale", "0.89");
    expect(icons[3]).toHaveAttribute("data-optical-scale", "0.89");
    expect(icons[4]).toHaveAttribute("data-optical-scale", "0.89");
    expect(icons[5]).toHaveAttribute("data-optical-scale", "0.89");
    // Reference 89% glyphs render at their natural 1.0 scale.
    expect(icons[6]).not.toHaveAttribute("data-optical-scale");

    for (const icon of icons.slice(0, 6)) {
      const scale = icon.getAttribute("data-optical-scale");
      expect(icon.style.getPropertyValue("--bk-icon-scale")).toBe(scale);
    }
  });

  it("preserves explicit size, color and class props alongside optical scaling", () => {
    const { container } = render(
      <NotesOutlined fontSize="small" color="primary" className="bk-custom-icon" sx={{ ml: 1 }} />,
    );
    const icon = container.querySelector<HTMLElement>(".bk-icon");
    expect(icon).toHaveClass("bk-icon", "bk-custom-icon");
    expect(icon).toHaveAttribute("data-optical-scale", "0.89");
    expect(icon?.style.fontSize).toBe("16px");
    expect(icon?.style.color).toBe("var(--color-primary)");
    expect(icon?.style.marginLeft).toBe("8px");
  });
});
