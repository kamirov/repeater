import { AlertTriangle } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { reportBrowserError } from "@/lib/errorReporting";

type Props = {
  children: ReactNode;
  /** Defaults to sending the error to the error reporter. */
  onError?: (error: unknown, info: ErrorInfo) => void;
  onReload?: () => void;
};

/** Catches render-time crashes, reports them, and offers a way back instead of a blank page. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    try {
      if (this.props.onError) this.props.onError(error, info);
      else void reportBrowserError(error, { componentStack: info.componentStack ?? undefined });
    } catch {
      // Reporting must never break the fallback.
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
        <AlertTriangle className="size-8 text-destructive" aria-hidden="true" />
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="text-sm text-muted-foreground">Repeater hit an unexpected error. Your saved data is safe. Reload to try again.</p>
        <Button onClick={this.props.onReload ?? (() => window.location.reload())}>Reload</Button>
      </div>
    );
  }
}
