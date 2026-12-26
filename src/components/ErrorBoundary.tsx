import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-canvas)] p-6 text-center text-[var(--text-primary)]">
        <div className="max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-8 shadow-elevated">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-danger)]/14 text-[var(--status-danger)]">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-extrabold text-[var(--text-primary)]">
            Une erreur inattendue est survenue
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Vos données locales restent en sécurité. Rechargez l’application pour reprendre immédiatement.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-6 text-sm font-bold text-white transition hover:brightness-110"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Recharger Innova Group</span>
          </button>
        </div>
      </div>
    );
  }
}
