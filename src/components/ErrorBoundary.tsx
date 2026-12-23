import React, { type ReactNode } from "react";

type Props = {
  children: ReactNode;
};

type State = {
  error: Error | null;
};

declare global {
  interface Window {
    __pomLastError?: unknown;
  }
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[ErrorBoundary]", error, info);
    window.__pomLastError = {
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
      timestamp: Date.now(),
    };
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const message = this.state.error.message || String(this.state.error);

    return (
      <div className="grid h-full w-full place-items-center bg-[var(--pom-bg)] p-6 text-[var(--pom-ink)]">
        <div className="w-full max-w-md overflow-hidden rounded-[4px] border border-[#141414] bg-[var(--pom-surface)] shadow-[var(--pom-shadow-lg)] ring-1 ring-inset ring-white/8">
          <div className="pom-lr-bar flex items-center gap-2.5 border-b border-[var(--pom-seam)] px-4 py-3">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] bg-[var(--pom-danger-soft)] text-xs font-bold text-[var(--pom-danger-ink)]">
              !
            </span>
            <h1 className="text-[14px] font-semibold text-[var(--pom-ink-strong)]">
              문제가 발생했습니다
            </h1>
          </div>
          <div className="px-4 py-4">
            <p className="mb-3 text-xs leading-relaxed text-[var(--pom-muted)]">
              화면 표시 중 오류가 발생했습니다. 다시 시도해도 해결되지 않으면 앱을
              다시 열어주세요.
            </p>
            <pre className="pom-scroll max-h-36 overflow-auto rounded-[4px] border border-[var(--pom-line)] bg-[var(--pom-bg)] p-3 font-mono text-[11px] whitespace-pre-wrap break-words text-[var(--pom-ink)]">
              {message}
            </pre>
          </div>
          <div className="pom-lr-toolbar flex justify-end border-t border-[var(--pom-seam)] px-4 py-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="pom-primary h-[27px] border border-[#0f488f] px-4 text-xs"
            >
              다시 시도
            </button>
          </div>
        </div>
      </div>
    );
  }
}
