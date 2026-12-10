import { Component, type ErrorInfo, type ReactNode } from "react";

type ErrorBoundaryProps = {
  children: ReactNode;
  // Optional override. When omitted, a built-in fallback is shown.
  fallback?: (reset: () => void, error: Error | null) => ReactNode;
};

type ErrorBoundaryState = { error: Error | null };

// Class component is the only supported way to catch render errors in React.
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the console entry minimal — never surface raw stack traces to users.
    if (typeof console !== "undefined") {
      console.error("Route crashed:", error.message, info.componentStack);
    }
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    const { children, fallback } = this.props;
    if (!error) return children;
    if (fallback) return fallback(this.reset, error);

    return (
      <section
        role="alert"
        aria-labelledby="error-heading"
        className="mx-auto max-w-150 py-14 text-center sm:py-20"
      >
        <p className="text-[11px] font-bold tracking-[0.8px] text-faint">SOMETHING WENT WRONG</p>
        <h1
          id="error-heading"
          className="mt-3 font-display text-[clamp(28px,4vw,40px)] font-bold tracking-[-1.5px]"
        >
          This page crashed.
        </h1>
        <p className="mx-auto mt-3 max-w-110 text-sm leading-[1.8] text-muted">
          Something unexpected happened while loading this view. The rest of the app still works — try again
          or go back to the dashboard.
        </p>
        <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={this.reset}
            className="inline-flex min-h-11.5 items-center justify-center rounded-[5px] bg-ink px-4 text-xs font-bold text-white transition-colors hover:bg-ink-hover"
          >
            Try again
          </button>
          <a
            href="/dashboard"
            className="inline-flex min-h-11.5 items-center justify-center rounded-[5px] border border-line px-4 text-xs font-bold transition-colors hover:bg-surface"
          >
            Back to dashboard
          </a>
        </div>
      </section>
    );
  }
}
