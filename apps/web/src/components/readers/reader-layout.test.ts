// 按实际阅读区域宽高验证布局，覆盖手机到高分屏而非只依赖窗口宽度。
// Checks layout from the actual reading surface across phones and high-resolution screens, not window width alone.
import { describe, expect, it } from "vitest";
import { tokens } from "../../theme/tokens";
import { readerPageLayout, readerShellHeight } from "./reader-layout";

describe("reader layout", () => {
  it("switches to a spread only when the actual reading surface reaches tablet width", () => {
    const tablet = readerPageLayout({
      surfaceWidth: tokens.layout.breakpointTablet,
      contentWidth: tokens.layout.breakpointTablet - tokens.spacing[6] * 2,
    });
    const narrowTablet = readerPageLayout({
      surfaceWidth: tokens.layout.breakpointTablet - tokens.spacing[1],
      contentWidth: tokens.layout.breakpointTablet - tokens.spacing[1] - tokens.spacing[6] * 2,
    });

    expect(tablet.spread).toBe(true);
    expect(tablet.visibleColumns).toBe(2);
    expect(narrowTablet.spread).toBe(false);
    expect(narrowTablet.visibleColumns).toBe(1);
  });

  it("matches the full available page width across phone, desktop, 4K and 5K reading surfaces", () => {
    const layouts = [320, 390, 768, 1024, 1440, 1920, 3840, 5120].map((surfaceWidth) => {
      const outerGutter = surfaceWidth < tokens.layout.breakpointMobile ? tokens.spacing[4] * 2 : tokens.spacing[6] * 2;
      return { surfaceWidth, layout: readerPageLayout({ surfaceWidth, contentWidth: surfaceWidth - outerGutter }) };
    });

    for (const { layout } of layouts) {
      expect(layout.pagePadding).toBe(0);
      expect(layout.articleWidth).toBeLessThanOrEqual(layout.contentWidth);
      expect(layout.articleWidth).toBeGreaterThanOrEqual(layout.contentWidth - 1);
      expect(layout.pageStride).toBe(layout.visibleColumns * (layout.columnWidth + layout.columnGap));
    }
    expect(layouts.at(-1)?.layout.columnWidth).toBeGreaterThan(tokens.layout.readingMax);
  });

  it("uses the current visible viewport height for the reader shell", () => {
    expect(readerShellHeight(844)).toBe(`${844 - tokens.layout.navHeight}px`);
    expect(readerShellHeight(390)).toBe(`${390 - tokens.layout.navHeight}px`);
    expect(readerShellHeight(undefined)).toBe(`calc(100dvh - ${tokens.layout.navHeight}px)`);
  });

  it("omits the global header height on mobile reader shells", () => {
    expect(readerShellHeight(844, false)).toBe("844px");
    expect(readerShellHeight(undefined, false)).toBe("100dvh");
    expect(readerShellHeight(null, false)).toBe("100dvh");
  });
});
