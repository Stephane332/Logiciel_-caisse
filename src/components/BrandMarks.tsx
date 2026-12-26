import React from 'react';

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  primaryColor?: string;
  className?: string;
}

const SIZE_MAP = {
  sm: 'h-9 w-9 rounded-[10px]',
  md: 'h-11 w-11 rounded-[12px]',
  lg: 'h-14 w-14 rounded-[16px]',
} as const;

/**
 * Logo dédié au logiciel de CAISSE (terminal / tiroir-caisse sombre + accent orange).
 * Volontairement distinct du logo de l'application client.
 */
export const PosBrandMark: React.FC<BrandMarkProps> = ({
  size = 'md',
  primaryColor = '#E8590C',
  className = '',
}) => (
  <div
    className={`flex shrink-0 items-center justify-center bg-[#1F1B16] shadow-sm ring-1 ring-[#3D352C] ${SIZE_MAP[size]} ${className}`}
    aria-hidden="true"
  >
    <svg viewBox="0 0 64 64" className="h-[70%] w-[70%]" fill="none">
      <rect x="10" y="9" width="44" height="22" rx="5" fill="#2E2821" stroke={primaryColor} strokeWidth="3" />
      <rect x="16" y="16" width="16" height="3.5" rx="1.75" fill="#FAF8F5" />
      <rect x="16" y="22.5" width="24" height="3" rx="1.5" fill={primaryColor} />
      <rect x="7" y="34" width="50" height="21" rx="5" fill="#FAF8F5" />
      <rect x="13" y="40" width="7" height="4" rx="1.5" fill="#1F1B16" />
      <rect x="23" y="40" width="7" height="4" rx="1.5" fill="#1F1B16" />
      <rect x="33" y="40" width="7" height="4" rx="1.5" fill="#1F1B16" />
      <rect x="43" y="40" width="8" height="11" rx="2" fill={primaryColor} />
      <rect x="13" y="47" width="27" height="4" rx="1.5" fill="#D5CBC0" />
    </svg>
  </div>
);

/**
 * Logo dédié à l'APPLICATION CLIENT (cloche de service orange chaude + blanc).
 * Volontairement distinct du logo du logiciel de caisse.
 */
export const ClientBrandMark: React.FC<BrandMarkProps> = ({
  size = 'md',
  primaryColor = '#E8590C',
  className = '',
}) => (
  <div
    className={`flex shrink-0 items-center justify-center shadow-sm ${SIZE_MAP[size]} ${className}`}
    style={{ backgroundColor: primaryColor }}
    aria-hidden="true"
  >
    <svg viewBox="0 0 64 64" className="h-[72%] w-[72%]" fill="none">
      <path d="M25 18C25 14 28 12.5 28 10" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeOpacity="0.88" />
      <path d="M32 16C32 12 35 10.5 35 8" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeOpacity="0.88" />
      <path d="M39 18C39 14 42 12.5 42 10" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeOpacity="0.88" />
      <circle cx="32" cy="24" r="3.5" fill="#FFFFFF" />
      <path d="M12 43C12 31.4 20.95 22 32 22C43.05 22 52 31.4 52 43H12Z" fill="#FFFFFF" />
      <path d="M20 37.5C21.5 30.5 26 26.8 31 26.3" stroke={primaryColor} strokeWidth="2.6" strokeLinecap="round" strokeOpacity="0.28" />
      <rect x="8" y="46.5" width="48" height="6" rx="3" fill="#FFFFFF" />
    </svg>
  </div>
);
