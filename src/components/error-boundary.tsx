import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { showHarborError } from "./harbor-error-event";

type State = { crashed: boolean; message: string };

export class HarborErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { crashed: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      crashed: true,
      message:
        error?.message ||
        t("Something blew up while rendering. Reload to recover, or send us the technical detail."),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    showHarborError({
      fatal: true,
      code: error.name || "Crash",
      title: "Crash",
      message:
        error.message ||
        "Something blew up while rendering. Reload to recover, or send us the technical detail.",
      detail: [
        `${error.name}: ${error.message}`,
        "",
        error.stack ?? "(no stack)",
        "",
        "Component stack:",
        info.componentStack ?? "(none)",
      ].join("\n"),
    });
  }

  render() {
    if (this.state.crashed) {
      return (
        <div
          role="alert"
          className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-canvas px-6 text-center text-ink"
        >
          <p className="text-[16px] font-semibold">{t("Crash")}</p>
          <p className="max-w-md text-[13.5px] text-ink-muted">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-10 items-center rounded-xl bg-ink px-4 text-[13px] font-semibold text-canvas"
          >
            {t("Reload")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

type SectionState = { hasError: boolean };

export class SectionErrorBoundary extends Component<
  { children: ReactNode; label?: string; compact?: boolean; resetKey?: string },
  SectionState
> {
  state: SectionState = { hasError: false };

  static getDerivedStateFromError(): SectionState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { resetKey?: string }) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn(`[boundary] ${this.props.label ?? "section"} failed`, error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-edge-soft bg-elevated/45 px-4 py-3 text-[13px] text-ink-muted"
        >
          <span>
            {this.props.label
              ? t("{section} could not be rendered.", { section: this.props.label })
              : t("This section could not be rendered.")}
          </span>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="mac-secondary-button shrink-0"
          >
            {t("Try again")}
          </button>
        </div>
      );
    }
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-12 text-center">
        <p role="alert" className="text-[15px] font-medium text-ink">
          {this.props.label
            ? t("{section} could not be rendered.", { section: this.props.label })
            : t("This screen could not be rendered.")}
        </p>
        <button
          type="button"
          onClick={() => this.setState({ hasError: false })}
          className="mac-secondary-button"
        >
          {t("Try again")}
        </button>
      </main>
    );
  }
}
