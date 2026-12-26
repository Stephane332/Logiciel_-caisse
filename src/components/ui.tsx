import React from 'react';

// 5.6 — Composants UI uniques et réutilisables branchés sur les variables CSS du thème.

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  fullWidth?: boolean;
  size?: 'md' | 'lg';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  fullWidth = false,
  size = 'md',
  className = '',
  style,
  type = 'button',
  ...props
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-[12px] font-semibold transition-all duration-150 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap cursor-pointer';
  const sizing =
    size === 'lg' ? 'min-h-[54px] px-5 text-[15px]' : 'min-h-[46px] px-4 text-[14px]';
  const width = fullWidth ? 'w-full' : '';

  const variantClasses: Record<ButtonVariant, string> = {
    primary: 'text-white shadow-sm hover:brightness-105',
    secondary:
      'border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[var(--surface-muted)]',
    danger:
      'border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)] hover:bg-[var(--status-danger)]/15',
    ghost:
      'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]',
  };

  return (
    <button
      type={type}
      className={`${base} ${sizing} ${width} ${variantClasses[variant]} ${className}`}
      style={variant === 'primary' ? { backgroundColor: 'var(--brand)', ...style } : style}
      {...props}
    />
  );
};

export const StatusPill: React.FC<{
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  label: string;
}> = ({ tone, label }) => {
  const toneStyles: Record<typeof tone, string> = {
    success: 'text-[var(--status-success)] bg-[var(--status-success)]/10 border-[var(--status-success)]/25',
    warning: 'text-[var(--status-warning)] bg-[var(--status-warning)]/10 border-[var(--status-warning)]/25',
    danger: 'text-[var(--status-danger)] bg-[var(--status-danger)]/10 border-[var(--status-danger)]/25',
    neutral: 'text-[var(--text-secondary)] bg-[var(--surface-muted)] border-[var(--border-subtle)]',
  };
  const dotColors: Record<typeof tone, string> = {
    success: 'bg-[var(--status-success)]',
    warning: 'bg-[var(--status-warning)]',
    danger: 'bg-[var(--status-danger)]',
    neutral: 'bg-[var(--text-secondary)]',
  };
  return (
    <span
      className={`inline-flex min-h-[30px] items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold whitespace-nowrap ${toneStyles[tone]}`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dotColors[tone]}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col items-center justify-center rounded-[14px] border border-dashed border-[var(--border-subtle)] bg-[var(--surface-card)] px-6 py-10 text-center">
    <p className="text-[17px] font-bold text-[var(--text-primary)]">{title}</p>
    {description && (
      <p className="mt-1.5 max-w-sm text-[14px] text-[var(--text-secondary)]">{description}</p>
    )}
    {action && <div className="mt-5">{action}</div>}
  </div>
);

export const ErrorState: React.FC<{
  title: string;
  description?: string;
  onRetry?: () => void;
}> = ({ title, description, onRetry }) => (
  <div className="flex flex-col items-center justify-center rounded-[14px] border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/8 px-6 py-8 text-center">
    <p className="text-[17px] font-bold text-[var(--status-danger)]">{title}</p>
    {description && (
      <p className="mt-1.5 max-w-md text-[14px] text-[var(--text-primary)]">{description}</p>
    )}
    {onRetry && (
      <Button variant="secondary" onClick={onRetry} className="mt-4">
        Réessayer
      </Button>
    )}
  </div>
);

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Annuler',
  tone = 'primary',
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-elevated">
        <h3 className="text-[18px] font-bold text-[var(--text-primary)]">{title}</h3>
        <p className="mt-2 text-[14px] leading-relaxed text-[var(--text-secondary)]">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <Button variant="ghost" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
