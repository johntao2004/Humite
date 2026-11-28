import { describe, expect, it } from "vitest";
import { statusTitle } from "./status-title";

describe("statusTitle", () => {
  it("strips Chinese and English terminal punctuation while keeping interior punctuation intact", () => {
    expect(statusTitle("加载中…")).toBe("加载中");
    expect(statusTitle("无法确认功能权限。")).toBe("无法确认功能权限");
    expect(statusTitle("Loading...")).toBe("Loading");
    expect(statusTitle("Access denied.")).toBe("Access denied");
    expect(statusTitle("Page not found!")).toBe("Page not found");
    expect(statusTitle("Ready?")).toBe("Ready");
    expect(statusTitle("v1.0.0 ready.")).toBe("v1.0.0 ready");
  });
});
