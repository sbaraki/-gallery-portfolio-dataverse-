/**
 * ErrorBoundary: prevents a malformed record or unexpected UI exception from blanking the entire Power Apps iframe.
 * Offers one-click recovery (Reload app or Close record) plus copyable diagnostic details.
 */
import { Button, MessageBar, MessageBarActions, MessageBarBody } from "@fluentui/react-components";
import { Copy16Regular } from "@fluentui/react-icons";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  scope?: "app" | "modal";
  /** Changing this key clears a caught error (for example, closing or switching the open record modal). */
  resetKey?: string;
  recoverLabel?: string;
  onRecover?(): void;
  children: ReactNode;
}

interface State {
  error?: Error;
  componentStack?: string;
  copied?: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[exhibitions-roadmap] UI error caught by ErrorBoundary:", error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? undefined });
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: undefined, componentStack: undefined, copied: false });
    }
  }

  private diagnosticText(): string {
    const { error, componentStack } = this.state;
    return [
      `Exhibitions Roadmap UI error (${this.props.scope ?? "app"})`,
      `Time: ${new Date().toISOString()}`,
      `Route: ${typeof location !== "undefined" ? location.hash || "#/" : "unknown"}`,
      `Message: ${error?.message ?? "Unknown error"}`,
      error?.stack ? `\nStack:\n${error.stack}` : "",
      componentStack ? `\nComponent stack:${componentStack}` : ""
    ].filter(Boolean).join("\n");
  }

  private copy = () => {
    const text = this.diagnosticText();
    navigator.clipboard?.writeText(text).then(
      () => this.setState({ copied: true }),
      () => this.setState({ copied: false })
    );
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const isModal = this.props.scope === "modal";
    const recover = () => {
      this.setState({ error: undefined, componentStack: undefined, copied: false });
      this.props.onRecover?.();
    };
    return (
      <div className={isModal ? "gp-error-modal" : "gp-center"} role="alert">
        <div className="gp-error-card">
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody>
              <b>{isModal ? "Couldn't display this record." : "Something went wrong."}</b>{" "}
              {error.message || "An unexpected error occurred."} Your saved Dataverse records are unaffected.
            </MessageBarBody>
            <MessageBarActions>
              <Button appearance="primary" size="small" onClick={recover}>
                {this.props.recoverLabel ?? (isModal ? "Close" : "Reload app")}
              </Button>
            </MessageBarActions>
          </MessageBar>
          <details className="gp-error-details">
            <summary>Technical details</summary>
            <div className="gp-error-actions">
              <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={this.copy}>
                {this.state.copied ? "Copied" : "Copy details"}
              </Button>
            </div>
            <pre>{this.diagnosticText()}</pre>
          </details>
        </div>
      </div>
    );
  }
}
