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
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F5] p-6 text-center text-[#1F1B16] dark:bg-[#17140F] dark:text-[#F5F1EB]">
        <div className="max-w-md rounded-3xl border border-[#E6DFD5] bg-white p-8 shadow-card dark:border-[#3A3228] dark:bg-[#231F19]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E03131]/12 text-[#E03131]">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-extrabold">Une erreur inattendue est survenue</h1>
          <p className="mt-2 text-sm text-[#6B645C] dark:text-[#B8AFA5]">
            Vos données locales restent en sécurité. Rechargez l’application pour reprendre immédiatement.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#E8590C] px-6 text-sm font-bold text-white"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Recharger Innova Group</span>
          </button>
        </div>
      </div>
    );
  }
}
