import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Clock, Minus, Plus, X } from 'lucide-react';
import { formatFcfa } from '../core/money';
import type { Product } from '../core/types';
import { FoodVisual } from '../components/FoodVisual';

interface ProductDetailSheetProps {
  product: Product | null;
  categoryName?: string;
  initialQty: number;
  inCart: boolean;
  initialNote?: string;
  available: boolean;
  maxStock: number | null;
  canOrder: boolean;
  primaryColor: string;
  onConfirm: (product: Product, quantity: number, note: string) => void;
  onClose: () => void;
}

export const ProductDetailSheet: React.FC<ProductDetailSheetProps> = ({
  product,
  categoryName,
  initialQty,
  inCart,
  initialNote = '',
  available,
  maxStock,
  canOrder,
  primaryColor,
  onConfirm,
  onClose,
}) => {
  const [qty, setQty] = useState(Math.max(1, initialQty));
  const [note, setNote] = useState(initialNote);

  useEffect(() => {
    if (product) {
      setQty(Math.max(1, initialQty));
      setNote(initialNote);
    }
  }, [product, initialQty, initialNote]);

  useEffect(() => {
    if (!product) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [product, onClose]);

  const canIncrement = maxStock === null || qty < maxStock;
  const lineTotal = product ? product.price * qty : 0;

  return (
    <AnimatePresence>
      {product && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-sheet-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 28 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-elevated sm:rounded-2xl"
          >
            {/* Scrim discret + poignée visuelle mobile */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-12 bg-gradient-to-b from-black/35 to-transparent sm:hidden" />
            <div className="pointer-events-none absolute left-1/2 top-2.5 z-20 h-1 w-10 -translate-x-1/2 rounded-full bg-white/85 sm:hidden" />

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la fiche produit"
              className="absolute right-3.5 top-3.5 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-xs transition hover:bg-black/75"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="overflow-y-auto">
              <FoodVisual
                product={product}
                className="aspect-[16/10] w-full rounded-none"
                soldOut={!available}
                priority
              />

              <div className="space-y-4 p-5 sm:p-6">
                <div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                    {categoryName && <span>{categoryName}</span>}
                    {categoryName && product.prepMinutes > 0 && <span aria-hidden="true">·</span>}
                    {product.prepMinutes > 0 && (
                      <span className="inline-flex items-center gap-1 normal-case tracking-normal">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{product.prepMinutes} min</span>
                      </span>
                    )}
                    {!available && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--status-danger)]">Épuisé</span>
                      </>
                    )}
                  </div>

                  <div className="mt-1.5 flex items-baseline justify-between gap-4">
                    <h2
                      id="product-sheet-title"
                      className="text-[22px] font-extrabold leading-tight tracking-tight text-[var(--text-primary)]"
                    >
                      {product.name}
                    </h2>
                    <span className="shrink-0 font-mono-num text-[20px] font-extrabold text-[var(--text-primary)]">
                      {formatFcfa(product.price)}
                    </span>
                  </div>

                  {product.description && (
                    <p className="mt-2 text-[14px] leading-relaxed text-[var(--text-secondary)]">
                      {product.description}
                    </p>
                  )}
                </div>

                {available && maxStock !== null && maxStock <= 5 && (
                  <p className="text-[13px] font-semibold text-[var(--status-warning)]">
                    Stock limité : {maxStock} restant{maxStock > 1 ? 's' : ''}
                  </p>
                )}

                <div className="border-t border-[var(--border-subtle)] pt-4">
                  <label
                    htmlFor="product-sheet-note"
                    className="block text-[13px] font-semibold text-[var(--text-primary)]"
                  >
                    Instruction particulière <span className="font-normal text-[var(--text-secondary)]">(facultatif)</span>
                  </label>
                  <textarea
                    id="product-sheet-note"
                    rows={2}
                    maxLength={140}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Ex. sans oignon, sauce à part, bien cuit…"
                    className="mt-2 w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 py-2.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--brand)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Barre d'action fixe */}
            <div className="flex items-center gap-3 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4 sm:px-6">
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-1">
                <button
                  type="button"
                  disabled={qty <= 1}
                  aria-label="Diminuer la quantité"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] disabled:opacity-35"
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="w-7 text-center font-mono-num text-[15px] font-bold text-[var(--text-primary)]">
                  {qty}
                </span>
                <button
                  type="button"
                  disabled={!canIncrement || !available}
                  aria-label="Augmenter la quantité"
                  onClick={() => setQty((q) => q + 1)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)] disabled:opacity-35"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                disabled={!canOrder || !available}
                onClick={() => {
                  onConfirm(product, qty, note.trim());
                  onClose();
                }}
                className="flex min-h-[48px] flex-1 items-center justify-between gap-2 rounded-xl px-4 text-[14px] font-bold text-white transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
                style={{ backgroundColor: primaryColor }}
              >
                <span>
                  {!available
                    ? 'Épuisé'
                    : inCart
                    ? 'Mettre à jour'
                    : 'Ajouter au panier'}
                </span>
                {available && (
                  <span className="font-mono-num font-extrabold">{formatFcfa(lineTotal)}</span>
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
