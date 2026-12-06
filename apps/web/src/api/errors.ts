import type { AppLocale, FileConflict, ManualUpgradeStep } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";

function parseManualSteps(raw: unknown): ManualUpgradeStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const steps: ManualUpgradeStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.title === "string"
      && typeof candidate.description === "string"
      && typeof candidate.command === "string"
    ) {
      steps.push({
        title: candidate.title,
        description: candidate.description,
        command: candidate.command,
      });
    }
  }
  return steps;
}

function parseConflicts(raw: unknown): FileConflict[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const conflicts: FileConflict[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.code === "string" && typeof candidate.message === "string") {
      conflicts.push({
        code: candidate.code as FileConflict["code"],
        message: candidate.message,
        ...(typeof candidate.path === "string" ? { path: candidate.path } : {}),
      });
    }
  }
  return conflicts;
}

/** Shared diagnostic model independent of transport and authentication contexts. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly traceId?: string,
    public readonly reasonCode?: string,
    public readonly manualSteps?: ManualUpgradeStep[],
    public readonly conflicts?: FileConflict[],
  ) { super(message); }
}

export function createApiRequestError(status: number, payload: unknown, options: {
  requestId?: string | null;
  fallbackMessage?: string;
  locale?: AppLocale;
} = {}): ApiRequestError {
  const locale = options.locale ?? getActiveLocale();
  const problem = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  const code = typeof problem.code === "string" && /^[A-Z0-9_]{1,100}$/.test(problem.code) ? problem.code : `HTTP_${status}`;
  const trace = problem.traceId ?? options.requestId;
  const traceId = typeof trace === "string" && /^[a-z0-9_-]{8,128}$/i.test(trace) ? trace : undefined;
  const knownProblem = typeof problem.type === "string" && problem.type.startsWith("urn:humite:error:");
  const exposeDetails = status < 500 || knownProblem;
  const detail = exposeDetails ? problem.detail ?? problem.title : undefined;
  const reasonCode = exposeDetails && typeof problem.reasonCode === "string" ? problem.reasonCode : undefined;
  const manualSteps = exposeDetails ? parseManualSteps(problem.manualSteps) : undefined;
  const conflicts = exposeDetails ? parseConflicts(problem.conflicts) : undefined;
  const fallback = options.fallbackMessage ?? (
    status >= 500
      ? translate(locale, "errors.http5xx")
      : status === 401
        ? translate(locale, "errors.http401")
        : translate(locale, "errors.httpFallback")
  );
  return new ApiRequestError(typeof detail === "string" ? detail : fallback, status, code, traceId, reasonCode, manualSteps, conflicts);
}
