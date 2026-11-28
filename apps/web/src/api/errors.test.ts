import { afterEach, describe, expect, it } from "vitest";
import { setActiveLocale } from "../i18n/active-locale";
import { createApiRequestError } from "./errors";

describe("createApiRequestError", () => {
  afterEach(() => {
    setActiveLocale("zh-CN");
  });

  it("preserves code, traceId, and known urn:humite:error details while suppressing unknown 5xx bodies", () => {
    const known = createApiRequestError(500, {
      type: "urn:humite:error:internal_error",
      code: "INTERNAL_ERROR",
      detail: "Server diagnostics message.",
      traceId: "trace-12345678",
    });
    expect(known.status).toBe(500);
    expect(known.code).toBe("INTERNAL_ERROR");
    expect(known.traceId).toBe("trace-12345678");
    expect(known.message).toBe("Server diagnostics message.");

    const unknown = createApiRequestError(502, { detail: "/secret/path" }, {
      requestId: "req-12345678",
      locale: "en",
    });
    expect(unknown.code).toBe("HTTP_502");
    expect(unknown.traceId).toBe("req-12345678");
    expect(unknown.message).toBe("The library service is temporarily unavailable. Please try again later.");
  });

  it("localizes fallback messages in zh-CN and en using explicit or active locale", () => {
    expect(createApiRequestError(401, {}, { locale: "zh-CN" }).message).toBe("登录已过期，请重新登录。");
    expect(createApiRequestError(401, {}, { locale: "en" }).message).toBe("Your session has expired. Please sign in again.");
    expect(createApiRequestError(400, {}, { locale: "zh-CN" }).message).toBe("请求失败，请稍后重试。");
    expect(createApiRequestError(400, {}, { locale: "en" }).message).toBe("Request failed. Please try again later.");

    setActiveLocale("en");
    expect(createApiRequestError(503, {}).message).toBe(
      "The library service is temporarily unavailable. Please try again later.",
    );
  });

  it("parses reasonCode and validated manualSteps on 409 UPGRADE_ENVIRONMENT_RESTRICTED while stripping unknown 5xx extras", () => {
    const restricted = createApiRequestError(409, {
      type: "urn:humite:error:upgrade_environment_restricted",
      code: "UPGRADE_ENVIRONMENT_RESTRICTED",
      detail: "Docker socket unavailable.",
      reasonCode: "DOCKER_SOCKET_MISSING",
      manualSteps: [
        { title: "Pull image", description: "Fetch new tag", command: "docker compose pull" },
        { title: 123, description: "Invalid", command: "echo skip" },
      ],
    });
    expect(restricted.status).toBe(409);
    expect(restricted.code).toBe("UPGRADE_ENVIRONMENT_RESTRICTED");
    expect(restricted.reasonCode).toBe("DOCKER_SOCKET_MISSING");
    expect(restricted.manualSteps).toEqual([
      { title: "Pull image", description: "Fetch new tag", command: "docker compose pull" },
    ]);

    const unknown5xx = createApiRequestError(500, {
      detail: "/internal/secret",
      reasonCode: "INTERNAL_LEAK",
      manualSteps: [{ title: "Nope", description: "Nope", command: "rm -rf" }],
    });
    expect(unknown5xx.reasonCode).toBeUndefined();
    expect(unknown5xx.manualSteps).toBeUndefined();
  });
});
