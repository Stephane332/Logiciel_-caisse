import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ShoppingBag,
  X,
} from 'lucide-react';

export interface ClientToastMessage {
  id: string;
  title: string;
  body?: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger';
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export type PhoneNotificationPermission = 'default' | 'granted' | 'denied' | 'unsupported';

export function getPhoneNotificationPermission(): PhoneNotificationPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestPhoneNotificationPermission(): Promise<PhoneNotificationPermission> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendClientPhoneNotification(title: string, body: string, tag?: string): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const notif = new Notification(title, {
      body,
      icon: '/client-icon.svg',
      badge: '/client-icon.svg',
      tag: tag || 'innova-order-update',
      renotify: true,
    } as NotificationOptions);
    window.setTimeout(() => notif.close(), 8000);
    return true;
  } catch {
    return false;
  }
}

const TONE_META: Record<
  NonNullable<ClientToastMessage['tone']>,
  { icon: React.ElementType; color: string }
> = {
  neutral: { icon: ShoppingBag, color: 'var(--brand)' },
  success: { icon: CheckCircle2, color: 'var(--status-success)' },
  warning: { icon: Clock, color: 'var(--status-warning)' },
  danger: { icon: AlertCircle, color: 'var(--status-danger)' },
};

export const ClientToastContainer: React.FC<{
  message: ClientToastMessage | null;
  primaryColor?: string;
  onDismiss: () => void;
}> = ({ message, primaryColor, onDismiss }) => {
  const tone = message?.tone || 'neutral';
  const durationMs = message?.durationMs ?? 3600;
  const meta = TONE_META[tone];
  const Icon = meta.icon;
  const accent = tone === 'neutral' && primaryColor ? primaryColor : meta.color;

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed left-0 right-0 top-[76px] z-50 flex justify-center px-3 sm:px-4"
    >
      <AnimatePresence mode="wait">
        {message && (
          <motion.div
            key={message.id}
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className="pointer-events-auto relative w-full max-w-md overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#1B1712] text-[#F5F1EB] shadow-elevated"
          >
            <div className="flex items-center gap-3 px-3.5 py-3 pr-2">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
                style={{ backgroundColor: accent }}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold leading-snug text-white sm:text-[14px]">
                  {message.title}
                </p>
                {message.body && (
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-[#CFC6BA]">
                    {message.body}
                  </p>
                )}
              </div>
              {message.actionLabel && message.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    message.onAction?.();
                    onDismiss();
                  }}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[12px] font-bold text-white transition hover:brightness-110 active:scale-95"
                  style={{ backgroundColor: accent }}
                >
                  <span>{message.actionLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Fermer"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#B8AFA5] transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="h-0.5 w-full bg-white/10">
              <div
                key={`bar-${message.id}`}
                className="animate-toast-drain h-full w-full"
                style={{
                  backgroundColor: accent,
                  ['--toast-ms' as string]: `${durationMs}ms`,
                }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
