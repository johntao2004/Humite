import { Component, type ReactNode } from "react";
import { Button } from "../ui/buttons";
import { ApiRequestError } from "../api/errors";
import { useI18n } from "../i18n/I18nContext";
import { HttpErrorPage, pageFailure, type PageFailure } from "../pages/HttpErrorPage";

const chunkReloadKey = "humite:chunk-reload-at";
const chunkReloadWindowMs = 60_000;

function isDynamicImportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:chunkloaderror|failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading chunk)/i.test(message);
}

function reloadForStaleChunk(error: unknown) {
  if (!isDynamicImportError(error)) return;
  try {
    const previous = Number(sessionStorage.getItem(chunkReloadKey));
    if (Number.isFinite(previous) && Date.now() - previous < chunkReloadWindowMs) return;
    sessionStorage.setItem(chunkReloadKey, String(Date.now()));
  } catch {
    // 存储受限时仍显示正常的恢复界面。
    // A restricted storage context still gets the regular recovery screen.
    return;
  }
  window.location.reload();
}

type ErrorBoundaryState =
  | { kind: "api"; error: ApiRequestError }
  | { kind: "chunk" | "render" }
  | null;

function ErrorBoundaryFallback({
  errorState,
  onReset,
}: {
  errorState: NonNullable<ErrorBoundaryState>;
  onReset: () => void;
}) {
  const { locale, t } = useI18n();
  const failure: PageFailure = errorState.kind === "api"
    ? pageFailure(errorState.error, locale)
    : errorState.kind === "chunk"
      ? { code: "PAGE_MODULE_LOAD_FAILED", reason: t("errors.boundary.chunkReason") }
      : { code: "CLIENT_RENDER_ERROR", reason: t("errors.boundary.renderReason") };

  return (
    <HttpErrorPage
      fullHeight
      failure={failure}
      title={t("errors.boundary.title")}
      onReturnToLogin={onReset}
      actions={
        <Button variant="contained" onClick={() => window.location.reload()}>
          {t("errors.boundary.reloadAction")}
        </Button>
      }
    />
  );
}

// 捕获意外渲染或延迟模块加载失败，避免整页空白。
/** Keep an unexpected render or lazy-chunk failure from leaving a blank page. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { errorState: ErrorBoundaryState }> {
  state: { errorState: ErrorBoundaryState } = { errorState: null };

  static getDerivedStateFromError(error: unknown): { errorState: ErrorBoundaryState } {
    if (error instanceof ApiRequestError) {
      return { errorState: { kind: "api", error } };
    }
    return { errorState: { kind: isDynamicImportError(error) ? "chunk" : "render" } };
  }

  componentDidCatch(error: unknown) { reloadForStaleChunk(error); }

  render() {
    if (!this.state.errorState) return this.props.children;
    return (
      <ErrorBoundaryFallback
        errorState={this.state.errorState}
        onReset={() => this.setState({ errorState: null })}
      />
    );
  }
}
