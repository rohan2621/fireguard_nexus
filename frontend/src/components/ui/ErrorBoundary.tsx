import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || "Unexpected rendering error" };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[260px] flex-col items-center justify-center rounded-card border border-risk-veryhigh/40 bg-surface p-8 text-center">
          <AlertTriangle className="mb-3 h-8 w-8 text-risk-veryhigh" />
          <h3 className="text-base font-semibold text-fgtext">Panel Recovery Mode</h3>
          <p className="mt-1 max-w-md text-xs text-fgmuted">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="focus-ring mt-4 inline-flex items-center gap-2 rounded-ctrl bg-accent px-4 py-2 text-xs font-semibold text-white transition-all duration-200 hover:bg-accent-hover"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
