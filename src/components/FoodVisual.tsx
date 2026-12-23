import React, { useState } from 'react';
import {
  Coffee,
  Drumstick,
  Flame,
  Layers,
  Sandwich,
  Soup,
  UtensilsCrossed,
} from 'lucide-react';
import type { Product } from '../core/types';

const TONE_MAP: Record<Product['accentTone'], { bg: string; fg: string; ring: string }> = {
  orange: {
    bg: 'from-[#FFF1E6] to-[#FBDAC3] dark:from-[#3B2618] dark:to-[#2B1D14]',
    fg: 'text-[#B84308] dark:text-[#FFB085]',
    ring: 'bg-[#E8590C]/12',
  },
  amber: {
    bg: 'from-[#FFF6E0] to-[#F9E3B1] dark:from-[#3A2E17] dark:to-[#2B2214]',
    fg: 'text-[#9A6300] dark:text-[#FFD170]',
    ring: 'bg-[#F59F00]/14',
  },
  terracotta: {
    bg: 'from-[#FDECE7] to-[#F6CFC4] dark:from-[#3A211D] dark:to-[#2A1916]',
    fg: 'text-[#A63A24] dark:text-[#F6A795]',
    ring: 'bg-[#C94A2A]/12',
  },
  olive: {
    bg: 'from-[#EEF4EA] to-[#D6E4CD] dark:from-[#222E1E] dark:to-[#1B2318]',
    fg: 'text-[#3D652C] dark:text-[#B3D8A0]',
    ring: 'bg-[#2F9E44]/12',
  },
  espresso: {
    bg: 'from-[#F1ECE6] to-[#DFD4C8] dark:from-[#302820] dark:to-[#241E18]',
    fg: 'text-[#5A4535] dark:text-[#DCC8B5]',
    ring: 'bg-[#5A4535]/12',
  },
  cream: {
    bg: 'from-[#F8F3EA] to-[#EBE0CE] dark:from-[#2E2921] dark:to-[#231F19]',
    fg: 'text-[#7B5D32] dark:text-[#E7CCA0]',
    ring: 'bg-[#A1783A]/12',
  },
};

export const FoodVisual: React.FC<{
  product: Pick<Product, 'name' | 'accentTone' | 'iconKey' | 'imageUrl'>;
  className?: string;
  soldOut?: boolean;
  priority?: boolean;
}> = ({ product, className = 'h-28', soldOut = false, priority = false }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = Boolean(product.imageUrl) && !imgFailed;
  const tone = TONE_MAP[product.accentTone] || TONE_MAP.orange;
  const Icon =
    product.iconKey === 'burger'
      ? Sandwich
      : product.iconKey === 'chicken'
      ? Drumstick
      : product.iconKey === 'wrap'
      ? Flame
      : product.iconKey === 'fries'
      ? UtensilsCrossed
      : product.iconKey === 'drink'
      ? Coffee
      : product.iconKey === 'combo'
      ? Layers
      : Soup;

  return (
    <div
      className={`relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br ${tone.bg} ${
        soldOut ? 'grayscale opacity-65' : ''
      } ${className}`}
    >
      {showImage ? (
        <>
          <img
            src={product.imageUrl}
            alt={product.name}
            loading={priority ? 'eager' : 'lazy'}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-transparent"
            aria-hidden="true"
          />
        </>
      ) : (
        <div className={`flex h-14 w-14 items-center justify-center rounded-2xl ${tone.ring}`} aria-hidden="true">
          <Icon className={`h-7 w-7 ${tone.fg}`} strokeWidth={1.8} />
        </div>
      )}

      {soldOut && (
        <div className="absolute inset-0 flex items-end justify-center bg-[#1F1B16]/35 p-2.5">
          <span className="w-full rounded-lg bg-[#1F1B16]/90 px-2.5 py-1.5 text-center text-[14px] font-semibold text-white backdrop-blur-xs">
            Épuisé
          </span>
        </div>
      )}
    </div>
  );
};
