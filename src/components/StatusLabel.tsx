import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Info, XCircle } from 'lucide-react';

export type SemanticTone = 'success' | 'warning' | 'danger' | 'neutral';

export const StatusLabel: React.FC<{
  tone: SemanticTone;
  label: string;
  className?: string;
}> = ({ tone, label, className = '' }) => {
  const styles: Record<SemanticTone, string> = {
    success: 'text-[var(--status-success)]',
    warning: 'text-[var(--status-warning)]',
    danger: 'text-[var(--status-danger)]',
    neutral: 'text-[var(--text-secondary)]',
  };
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
      ? Clock
      : tone === 'danger'
      ? XCircle
      : Info;

  return (
    <span className={`inline-flex items-center gap-1.5 text-[14px] font-semibold whitespace-nowrap ${styles[tone]} ${className}`}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};

export const InlineAlert: React.FC<{
  tone: 'warning' | 'danger' | 'success' | 'info';
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ tone, title, description, action }) => {
  const box: Record<string, string> = {
    warning: 'border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 text-[var(--text-primary)]',
    danger: 'border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 text-[var(--text-primary)]',
    success: 'border-[var(--status-success)]/35 bg-[var(--status-success)]/10 text-[var(--text-primary)]',
    info: 'border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-primary)]',
  };
  const iconColor: Record<string, string> = {
    warning: 'text-[var(--status-warning)]',
    danger: 'text-[var(--status-danger)]',
    success: 'text-[var(--status-success)]',
    info: 'text-[var(--text-secondary)]',
  };
  const Icon =
    tone === 'danger'
      ? XCircle
      : tone === 'warning'
      ? AlertTriangle
      : tone === 'success'
      ? CheckCircle2
      : Info;

  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${box[tone]}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor[tone]}`} aria-hidden="true" />
        <div>
          <p className="text-[14px] font-semibold leading-snug">{title}</p>
          {description && (
            <p className="mt-0.5 text-[14px] leading-snug text-[var(--text-secondary)]">
              {description}
            </p>
          )}
        </div>
      </div>
      {action}
    </div>
  );
};
