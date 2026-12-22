import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Info, XCircle } from 'lucide-react';

export type SemanticTone = 'success' | 'warning' | 'danger' | 'neutral';

export const StatusLabel: React.FC<{
  tone: SemanticTone;
  label: string;
  className?: string;
}> = ({ tone, label, className = '' }) => {
  const styles: Record<SemanticTone, string> = {
    success: 'text-[#1F6F2E] dark:text-[#7DE090]',
    warning: 'text-[#9A6300] dark:text-[#FFD170]',
    danger: 'text-[#B42323] dark:text-[#FF9B9B]',
    neutral: 'text-[#6B645C] dark:text-[#B8AFA5]',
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
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${styles[tone]} ${className}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
    warning: 'border-[#F59F00]/40 bg-[#F59F00]/10 text-[#6F4600] dark:bg-[#F59F00]/15 dark:text-[#FFE0A3]',
    danger: 'border-[#E03131]/35 bg-[#E03131]/8 text-[#8C1B1B] dark:bg-[#E03131]/15 dark:text-[#FFB3B3]',
    success: 'border-[#2F9E44]/35 bg-[#2F9E44]/8 text-[#1B6027] dark:bg-[#2F9E44]/15 dark:text-[#A4F0B3]',
    info: 'border-[#E6DFD5] bg-[#F2EDE6] text-[#1F1B16] dark:border-[#3A3228] dark:bg-[#2D271F] dark:text-[#F5F1EB]',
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
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold">{title}</p>
          {description && <p className="mt-0.5 text-xs opacity-90">{description}</p>}
        </div>
      </div>
      {action}
    </div>
  );
};
