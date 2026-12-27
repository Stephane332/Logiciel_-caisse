import React, { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { History, ImagePlus, PackagePlus, Plus, Power, Trash2, X } from 'lucide-react';
import { hasPermission } from '../core/auth';
import { formatFcfa, generateUuid } from '../core/money';
import { getProductAvailability } from '../core/stock';
import type { AppDatabase, Product, StaffUser } from '../core/types';
import { fileToCompressedDataUrl, STUDIO_DISH_IMAGES } from '../services/media';
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';
import { ConfirmDialog } from '../components/ui';

interface PosStockMenuViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
  onToggleManualSoldOut: (productId: string) => void;
  onRestock: (productId: string, qty: number, note: string) => void;
  onUpsertProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => 'deleted' | 'archived';
  onAddCategory: (name: string) => string;
}

export const PosStockMenuView: React.FC<PosStockMenuViewProps> = ({
  db,
  currentUser,
  onToggleManualSoldOut,
  onRestock,
  onUpsertProduct,
  onDeleteProduct,
  onAddCategory,
}) => {
  const canEditMenu = hasPermission(currentUser.role, 'edit_menu_prices');
  const canManageStock = hasPermission(currentUser.role, 'manage_stock');

  const [tab, setTab] = useState<'products' | 'movements'>('products');
  const [restockModal, setRestockModal] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('10');
  const [restockNote, setRestockNote] = useState('Réapprovisionnement');
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [initialStockQty, setInitialStockQty] = useState('10');
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const brand = db.restaurant.primaryColor || '#E8590C';
  const menuProducts = db.products.filter((p) => !p.deleted);

  const openNewProduct = () => {
    const firstCat = db.categories[0]?.id || '';
    const defaultPreset = STUDIO_DISH_IMAGES[0];
    setEditProduct({
      id: generateUuid(),
      restaurant_id: db.restaurant.restaurant_id,
      categoryId: firstCat,
      name: '',
      description: '',
      price: 2000,
      prepMinutes: 12,
      resellable: true,
      trackStock: false,
      lowStockThreshold: 5,
      manualSoldOut: false,
      active: true,
      accentTone: defaultPreset.accentTone,
      iconKey: defaultPreset.iconKey,
      imageUrl: defaultPreset.url,
    });
    setInitialStockQty('10');
  };

  const handlePhotoUpload = async (evt: React.ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    if (!file || !editProduct) return;
    setUploadingPhoto(true);
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setEditProduct({ ...editProduct, imageUrl: dataUrl });
    } catch {
      setFeedback('Impossible de lire ce fichier image.');
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProduct || !editProduct.name.trim()) return;

    let categoryId = editProduct.categoryId;
    if (!categoryId) {
      const catLabel = newCategoryName.trim() || 'Plats';
      categoryId = onAddCategory(catLabel);
      setNewCategoryName('');
    }

    const existingProd = db.products.find((p) => p.id === editProduct.id && !p.deleted);
    const needsInitialStock =
      editProduct.trackStock &&
      (!existingProd || (!existingProd.trackStock && !db.stockMovements.some((m) => m.productId === editProduct.id)));
    onUpsertProduct({
      ...editProduct,
      categoryId,
      name: editProduct.name.trim(),
      price: Math.max(0, Math.round(editProduct.price)),
      prepMinutes: Math.max(1, Math.round(editProduct.prepMinutes)),
    });
    if (needsInitialStock) {
      const startQty = Math.round(Number(initialStockQty));
      if (Number.isFinite(startQty) && startQty > 0) {
        onRestock(editProduct.id, startQty, 'Stock initial');
      }
    }
    setFeedback(`Produit « ${editProduct.name.trim()} » enregistré.`);
    setEditProduct(null);
  };

  const handleCreateCategoryInline = () => {
    if (!newCategoryName.trim()) return;
    const id = onAddCategory(newCategoryName.trim());
    if (editProduct) {
      setEditProduct({ ...editProduct, categoryId: id });
    }
    setFeedback(`Catégorie « ${newCategoryName.trim()} » créée.`);
    setNewCategoryName('');
  };

  const handleConfirmRestock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockModal) return;
    const qty = Math.round(Number(restockQty));
    if (!Number.isFinite(qty) || qty === 0) return;
    onRestock(restockModal.id, qty, restockNote);
    setFeedback(`Stock mis à jour pour ${restockModal.name} (${qty > 0 ? '+' : ''}${qty}).`);
    setRestockModal(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold text-[var(--text-primary)]">
            Stock et menu
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Ajoutez vos catégories, vos plats avec photos et suivez vos stocks par mouvement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1">
            <button
              type="button"
              onClick={() => setTab('products')}
              className={`min-h-[40px] rounded-lg px-3 text-sm font-semibold transition ${
                tab === 'products'
                  ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Produits ({menuProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('movements')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition ${
                tab === 'movements'
                  ? 'bg-[var(--text-primary)] text-[var(--ink-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mouvements</span>
            </button>
          </div>
          {canEditMenu && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={openNewProduct}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-white shadow-sm"
              style={{ backgroundColor: brand }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Nouveau plat</span>
            </motion.button>
          )}
        </div>
      </div>

      {!canEditMenu && (
        <InlineAlert
          tone="info"
          title="Droits caissier"
          description="Vous pouvez activer le bouton Épuisé en cas d’urgence. Seul le gérant modifie les prix et le stock."
        />
      )}

      {feedback && <InlineAlert tone="success" title={feedback} />}

      {tab === 'products' ? (
        menuProducts.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-card)] p-10 text-center shadow-card"
          >
            <div className="mb-5 grid grid-cols-3 gap-2.5 sm:grid-cols-5">
              {STUDIO_DISH_IMAGES.map((img) => (
                <img
                  key={img.id}
                  src={img.url}
                  alt={img.label}
                  className="h-16 w-20 rounded-xl object-cover shadow-xs"
                />
              ))}
            </div>
            <h3 className="text-xl font-extrabold text-[var(--text-primary)]">
              Votre carte est vide pour le moment
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
              Créez votre premier plat en choisissant une photo studio ou en important vos propres clichés depuis votre appareil.
            </p>
            {canEditMenu && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={openNewProduct}
                className="mt-5 inline-flex min-h-[50px] items-center gap-2 rounded-xl px-6 text-sm font-bold text-white shadow-md"
                style={{ backgroundColor: brand }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Créer mon premier plat</span>
              </motion.button>
            )}
          </motion.div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-card">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[14px] font-semibold text-[var(--text-secondary)]">
                  <th className="px-4 py-3">Plat</th>
                  <th className="whitespace-nowrap px-4 py-3">Prix</th>
                  <th className="whitespace-nowrap px-3 py-3">Prép.</th>
                  <th className="whitespace-nowrap px-4 py-3">Stock</th>
                  <th className="whitespace-nowrap px-3 py-3">Statut</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {menuProducts.map((p) => {
                  const avail = getProductAvailability(p, db.stockMovements, db.orders);
                  const catName = db.categories.find((c) => c.id === p.categoryId)?.name || '—';
                  return (
                    <tr key={p.id} className={!p.active ? 'opacity-55' : ''}>
                      <td className="max-w-[300px] px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-14 shrink-0">
                            <FoodVisual product={p} className="h-11 rounded-lg" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[var(--text-primary)]">
                              {p.name}
                            </p>
                            <p className="truncate text-[14px] text-[var(--text-secondary)]">
                              {catName} · {p.resellable ? 'Revendable' : 'Non revendable'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono-num font-bold text-[var(--text-primary)]">
                        {formatFcfa(p.price)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono-num text-[var(--text-secondary)]">
                        {p.prepMinutes} min
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono-num text-[14px]">
                        {p.trackStock ? (
                          <span>
                            <strong className="text-[var(--text-primary)]">
                              {avail.availableStock}
                            </strong>{' '}
                            <span className="text-[var(--text-secondary)]">
                              (rés. {avail.reservedQty})
                            </span>
                          </span>
                        ) : (
                          <span className="text-[var(--text-secondary)]">Illimité</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {!p.active ? (
                          <StatusLabel tone="neutral" label="Désactivé" />
                        ) : !avail.isAvailable ? (
                          <StatusLabel tone="danger" label="Épuisé" />
                        ) : avail.isLowStock ? (
                          <StatusLabel tone="warning" label="Stock bas" />
                        ) : (
                          <StatusLabel tone="success" label="En vente" />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex flex-nowrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onToggleManualSoldOut(p.id)}
                            className={`inline-flex min-h-[40px] items-center gap-1 rounded-lg border px-2.5 text-[14px] font-semibold whitespace-nowrap ${
                              p.manualSoldOut
                                ? 'border-[var(--status-success)]/40 bg-[var(--status-success)]/10 text-[var(--status-success)]'
                                : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                            }`}
                          >
                            <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{p.manualSoldOut ? 'Remettre' : 'Épuisé'}</span>
                          </button>
                          {canManageStock && p.trackStock && (
                            <button
                              type="button"
                              onClick={() => {
                                setRestockModal(p);
                                setRestockQty('10');
                                setRestockNote('Réapprovisionnement');
                              }}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 text-[14px] font-semibold whitespace-nowrap text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                            >
                              <PackagePlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Stock</span>
                            </button>
                          )}
                          {canEditMenu && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditProduct({ ...p })}
                                className="inline-flex min-h-[40px] items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5 text-[14px] font-semibold whitespace-nowrap text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                              >
                                Modifier
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(p)}
                                aria-label={`Supprimer ${p.name}`}
                                title="Supprimer ce plat"
                                className="inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 text-[var(--status-danger)] hover:bg-[var(--status-danger)]/15"
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : db.stockMovements.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-card)] p-10 text-center text-sm text-[var(--text-secondary)]">
          Aucun mouvement de stock enregistré pour le moment.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-card">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[14px] font-semibold text-[var(--text-secondary)]">
                <th className="px-4 py-3">Heure</th>
                <th className="px-4 py-3">Plat</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Variation</th>
                <th className="px-4 py-3">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] dark:divide-[var(--border-subtle)]">
              {db.stockMovements.slice(0, 60).map((mv) => {
                const name = db.products.find((p) => p.id === mv.productId)?.name || mv.productId;
                return (
                  <tr key={mv.id}>
                    <td className="px-4 py-2.5 font-mono-num text-[14px] text-[var(--text-secondary)]">
                      {new Date(mv.createdAt).toLocaleString('fr-FR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                      {name}
                    </td>
                    <td className="px-4 py-2.5 text-[14px] text-[var(--text-secondary)]">
                      {mv.type}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-mono-num font-bold ${
                        mv.quantityDelta >= 0
                          ? 'text-[#1F6F2E] dark:text-[#7DE090]'
                          : 'text-[#B42323] dark:text-[#FF9B9B]'
                      }`}
                    >
                      {mv.quantityDelta >= 0 ? `+${mv.quantityDelta}` : mv.quantityDelta}
                    </td>
                    <td className="px-4 py-2.5 text-[14px] text-[var(--text-secondary)]">
                      {mv.note}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AnimatePresence>
        {restockModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94 }}
              onSubmit={handleConfirmRestock}
              className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  Réapprovisionner : {restockModal.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setRestockModal(null)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[var(--text-secondary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>Fermer</span>
                </button>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">
                  Quantité à ajouter (ou négatif pour correction)
                </label>
                <input
                  type="number"
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 font-mono-num text-lg font-bold dark:bg-[var(--surface-muted)]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">Note</label>
                <input
                  type="text"
                  value={restockNote}
                  onChange={(e) => setRestockNote(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-sm dark:bg-[var(--surface-muted)]"
                />
              </div>
              <button
                type="submit"
                className="min-h-[52px] w-full rounded-xl bg-[#2F9E44] text-sm font-bold text-white"
              >
                Valider le mouvement
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {editProduct && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94 }}
              onSubmit={handleSaveProduct}
              className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-[var(--text-primary)]">
                  Fiche produit
                </h3>
                <button
                  type="button"
                  onClick={() => setEditProduct(null)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[var(--text-secondary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>Fermer</span>
                </button>
              </div>

              {/* Sélecteur photo studio + import */}
              <div>
                <span className="mb-2 block text-[14px] font-semibold text-[var(--text-primary)]">
                  Photo du plat (galerie studio ou import)
                </span>
                <div className="mb-2.5 h-36 w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] ">
                  <FoodVisual product={editProduct} className="h-full w-full rounded-none" />
                </div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {STUDIO_DISH_IMAGES.map((preset) => {
                    const selected = editProduct.imageUrl === preset.url;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          setEditProduct({
                            ...editProduct,
                            imageUrl: preset.url,
                            iconKey: preset.iconKey,
                            accentTone: preset.accentTone,
                          })
                        }
                        className={`overflow-hidden rounded-xl border-2 transition ${
                          selected
                            ? 'scale-[1.03]'
                            : 'border-transparent opacity-75 hover:opacity-100'
                        }`}
                        style={selected ? { borderColor: brand } : undefined}
                        title={preset.label}
                      >
                        <img
                          src={preset.url}
                          alt={preset.label}
                          className="h-12 w-full object-cover"
                        />
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingPhoto}
                    className="flex h-12 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[14px] font-semibold text-[var(--text-secondary)] hover:border-[var(--text-primary)] dark:border-[#554A3C] dark:bg-[var(--surface-muted)] dark:text-[var(--text-secondary)]"
                  >
                    <ImagePlus className="h-4 w-4" aria-hidden="true" />
                    <span>{uploadingPhoto ? '...' : 'Importer'}</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handlePhotoUpload}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">Nom du plat</label>
                <input
                  type="text"
                  required
                  placeholder="Ex. Smash Burger Maison"
                  value={editProduct.name}
                  onChange={(e) => setEditProduct({ ...editProduct, name: e.target.value })}
                  className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">Description</label>
                <input
                  type="text"
                  placeholder="Ingrédients ou détails..."
                  value={editProduct.description}
                  onChange={(e) => setEditProduct({ ...editProduct, description: e.target.value })}
                  className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium">Prix (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={editProduct.price}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, price: Number(e.target.value) })
                    }
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm font-bold dark:bg-[var(--surface-muted)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">Préparation (min)</label>
                  <input
                    type="number"
                    min={1}
                    value={editProduct.prepMinutes}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, prepMinutes: Number(e.target.value) })
                    }
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm dark:bg-[var(--surface-muted)]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium">Catégorie</label>
                {db.categories.length > 0 && (
                  <select
                    value={editProduct.categoryId}
                    onChange={(e) => setEditProduct({ ...editProduct, categoryId: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-sm dark:bg-[var(--surface-muted)]"
                  >
                    {db.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Nouvelle catégorie (ex. Burgers, Boissons)"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    className="min-h-[42px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 text-[14px] dark:bg-[var(--surface-muted)]"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCategoryInline}
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[14px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Créer</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-2 text-sm sm:grid-cols-3">
                <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5 ">
                  <input
                    type="checkbox"
                    checked={editProduct.resellable}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, resellable: e.target.checked })
                    }
                  />
                  <span>Revendable</span>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5 ">
                  <input
                    type="checkbox"
                    checked={editProduct.trackStock}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, trackStock: e.target.checked })
                    }
                  />
                  <span>Suivi stock</span>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5 ">
                  <input
                    type="checkbox"
                    checked={editProduct.active}
                    onChange={(e) => setEditProduct({ ...editProduct, active: e.target.checked })}
                  />
                  <span>Actif en vente</span>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5 sm:col-span-3">
                  <input
                    type="checkbox"
                    checked={editProduct.manualSoldOut}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, manualSoldOut: e.target.checked })
                    }
                  />
                  <span>
                    Marqué épuisé manuellement{' '}
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      (masqué à la vente même s’il reste du stock)
                    </span>
                  </span>
                </label>
              </div>
              {editProduct.trackStock &&
                (!db.products.some((p) => p.id === editProduct.id && !p.deleted) ||
                  (!db.products.find((p) => p.id === editProduct.id)?.trackStock &&
                    !db.stockMovements.some((m) => m.productId === editProduct.id))) && (
                <div>
                  <label
                    htmlFor="initial-stock-qty"
                    className="mb-1 block text-sm font-semibold text-[var(--text-primary)]"
                  >
                    Stock initial (unités disponibles dès maintenant)
                  </label>
                  <input
                    id="initial-stock-qty"
                    type="number"
                    min={0}
                    step={1}
                    value={initialStockQty}
                    onChange={(e) => setInitialStockQty(e.target.value)}
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3 font-mono-num text-sm text-[var(--text-primary)]"
                  />
                </div>
              )}
              <div className="flex items-center justify-between gap-3 pt-1">
                {db.products.some((p) => p.id === editProduct.id && !p.deleted) ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editProduct;
                      setEditProduct(null);
                      setDeleteTarget(target);
                    }}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10 px-4 text-[14px] font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/15"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Supprimer</span>
                  </button>
                ) : (
                  <span />
                )}
                <motion.button
                  type="submit"
                  whileTap={{ scale: 0.98 }}
                  className="min-h-[50px] flex-1 rounded-xl px-4 text-sm font-bold text-white shadow-md"
                  style={{ backgroundColor: brand }}
                >
                  Enregistrer le plat
                </motion.button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Supprimer « ${deleteTarget.name} » ?` : ''}
        description="Ce plat sera immédiatement retiré de la caisse et de l’application client. S’il apparaît déjà dans des ventes passées, son historique comptable restera intact."
        confirmLabel="Supprimer le plat"
        tone="danger"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          const res = onDeleteProduct(deleteTarget.id);
          setFeedback(
            res === 'archived'
              ? `Plat « ${deleteTarget.name} » retiré de la carte (historique conservé).`
              : `Plat « ${deleteTarget.name} » supprimé.`
          );
          setDeleteTarget(null);
        }}
      />
    </div>
  );
};
