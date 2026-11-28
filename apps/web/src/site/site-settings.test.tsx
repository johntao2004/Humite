import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, DEFAULT_SITE_SETTINGS, type SiteSettings } from "../api/client";
import { TestProviders } from "../test/TestProviders";
import { useSiteSettings } from "./site-settings";

describe("useSiteSettings", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns a memoized object reference across unrelated parent re-renders", () => {
    vi.spyOn(api, "siteSettings").mockResolvedValue({ ...DEFAULT_SITE_SETTINGS });
    const captured: SiteSettings[] = [];

    function Probe({ tick }: { tick: number }) {
      void tick;
      captured.push(useSiteSettings());
      return null;
    }

    const { rerender } = render(
      <TestProviders>
        <Probe tick={1} />
      </TestProviders>,
    );
    rerender(
      <TestProviders>
        <Probe tick={2} />
      </TestProviders>,
    );

    expect(captured.length).toBeGreaterThanOrEqual(2);
    expect(captured[1]).toBe(captured[0]);
  });
});
