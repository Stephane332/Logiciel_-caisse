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

export const FoodVisual: React.FC<{
  product: Pick<Product, 'name' | 'accentTone' | 'iconKey' | 'imageUrl'>;
  className?: string;
  soldOut?: boolean;
  priority?: boolean;
}> = ({ product, className = 'h-28', soldOut = false, priority = false }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = Boolean(product.imageUrl) && !imgFailed;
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
      className={`relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-[var(--surface-muted)] ${
        soldOut ? 'grayscale opacity-65' : ''
      } ${className}`}
    >
      {showImage ? (
        <img
          src={product.imageUrl}
          alt={product.name}
          loading={priority ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center bg-[var(--surface-muted)] text-[var(--text-secondary)]/55"
          aria-hidden="true"
        >
          <Icon className="h-7 w-7" strokeWidth={1.5} />
        </div>
      )}

      {soldOut && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 p-2">
          <span className="rounded-md bg-[#17140F]/92 px-2.5 py-1 text-[12px] font-semibold uppercase tracking-wide text-white">
            Épuisé
          </span>
        </div>
      )}
    </div>
  );
};
