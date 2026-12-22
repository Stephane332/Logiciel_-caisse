import React, { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { History, ImagePlus, PackagePlus, Plus, Power, X } from 'lucide-react';
import { hasPermission } from '../core/auth';
import { formatFcfa, generateUuid } from '../core/money';
import { getProductAvailability } from '../core/stock';
import type { AppDatabase, Product, StaffUser } from '../core/types';
import { fileToCompressedDataUrl, STUDIO_DISH_IMAGES } from '../services/media';
import { FoodVisual } from '../components/FoodVisual';
import { InlineAlert, StatusLabel } from '../components/StatusLabel';

interface PosStockMenuViewProps {
  db: AppDatabase;
  currentUser: StaffUser;
  onToggleManualSoldOut: (productId: string) => void;
  onRestock: (productId: string, qty: number, note: string) => void;
  onUpsertProduct: (product: Product) => void;
  onAddCategory: (name: string) => string;
}

export const PosStockMenuView: React.FC<PosStockMenuViewProps> = ({
  db,
  currentUser,
  onToggleManualSoldOut,
  onRestock,
  onUpsertProduct,
  onAddCategory,
}) => {
  const canEditMenu = hasPermission(currentUser.role, 'edit_menu_prices');
  const canManageStock = hasPermission(currentUser.role, 'manage_stock');

  const [tab, setTab] = useState<'products' | 'movements'>('products');
  const [restockModal, setRestockModal] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('10');
  const [restockNote, setRestockNote] = useState('Réapprovisionnement');
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const brand = db.restaurant.primaryColor || '#E8590C';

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

    onUpsertProduct({
      ...editProduct,
      categoryId,
      name: editProduct.name.trim(),
      price: Math.max(0, Math.round(editProduct.price)),
      prepMinutes: Math.max(1, Math.round(editProduct.prepMinutes)),
    });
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
          <h2 className="text-2xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            Stock et menu
          </h2>
          <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
            Ajoutez vos catégories, vos plats avec photos et suivez vos stocks par mouvement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white p-1 dark:border-[#334155] dark:bg-[#111827]">
            <button
              type="button"
              onClick={() => setTab('products')}
              className={`min-h-[40px] rounded-lg px-3 text-sm font-semibold ${
                tab === 'products'
                  ? 'bg-[#0F172A] text-white dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                  : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              Produits ({db.products.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('movements')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-semibold ${
                tab === 'movements'
                  ? 'bg-[#0F172A] text-white dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                  : 'text-[#475569] dark:text-[#94A3B8]'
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
        db.products.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center pos-shadow-panel dark:border-[#334155] dark:bg-[#111827]"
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
            <h3 className="text-xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Votre carte est vide pour le moment
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-[#475569] dark:text-[#94A3B8]">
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
          <div className="overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white pos-shadow-panel dark:border-[#334155] dark:bg-[#111827]">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-[#475569] dark:border-[#334155] dark:text-[#94A3B8]">
                  <th className="px-4 py-3">Plat</th>
                  <th className="px-4 py-3">Prix</th>
                  <th className="px-4 py-3">Prép.</th>
                  <th className="px-4 py-3">Dispo / Réservé</th>
                  <th className="px-4 py-3">Statut</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                {db.products.map((p) => {
                  const avail = getProductAvailability(p, db.stockMovements, db.orders);
                  const catName = db.categories.find((c) => c.id === p.categoryId)?.name || '—';
                  return (
                    <tr key={p.id} className={!p.active ? 'opacity-55' : ''}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-14 shrink-0">
                            <FoodVisual product={p} className="h-11 rounded-lg" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                              {p.name}
                            </p>
                            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                              {catName} · {p.resellable ? 'Revendable' : 'Non revendable'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-num font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatFcfa(p.price)}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[#475569] dark:text-[#94A3B8]">
                        {p.prepMinutes} min
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs">
                        {p.trackStock ? (
                          <span>
                            <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                              {avail.availableStock}
                            </strong>{' '}
                            <span className="text-[#475569] dark:text-[#94A3B8]">
                              (réservé : {avail.reservedQty})
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#475569] dark:text-[#94A3B8]">Illimité</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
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
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onToggleManualSoldOut(p.id)}
                            className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
                              p.manualSoldOut
                                ? 'border-[#2F9E44]/40 bg-[#2F9E44]/10 text-[#1F6F2E] dark:text-[#7DE090]'
                                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]'
                            }`}
                          >
                            <Power className="h-3.5 w-3.5" aria-hidden="true" />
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
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
                            >
                              <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Stock</span>
                            </button>
                          )}
                          {canEditMenu && (
                            <button
                              type="button"
                              onClick={() => setEditProduct({ ...p })}
                              className="inline-flex min-h-[38px] items-center rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#111827] dark:text-[#F8FAFC]"
                            >
                              Modifier
                            </button>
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
        <div className="rounded-2xl border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#475569] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
          Aucun mouvement de stock enregistré pour le moment.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white pos-shadow-panel dark:border-[#334155] dark:bg-[#111827]">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-[#475569] dark:border-[#334155] dark:text-[#94A3B8]">
                <th className="px-4 py-3">Heure</th>
                <th className="px-4 py-3">Plat</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Variation</th>
                <th className="px-4 py-3">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
              {db.stockMovements.slice(0, 60).map((mv) => {
                const name = db.products.find((p) => p.id === mv.productId)?.name || mv.productId;
                return (
                  <tr key={mv.id}>
                    <td className="px-4 py-2.5 font-mono-num text-xs text-[#475569] dark:text-[#94A3B8]">
                      {new Date(mv.createdAt).toLocaleString('fr-FR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {name}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[#475569] dark:text-[#94A3B8]">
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
                    <td className="px-4 py-2.5 text-xs text-[#475569] dark:text-[#94A3B8]">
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
              className="w-full max-w-md space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl dark:border-[#334155] dark:bg-[#111827]"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Réapprovisionner : {restockModal.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setRestockModal(null)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[#475569]"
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
                  className="min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 font-mono-num text-lg font-bold dark:border-[#334155] dark:bg-[#1E293B]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">Note</label>
                <input
                  type="text"
                  value={restockNote}
                  onChange={(e) => setRestockNote(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 text-sm dark:border-[#334155] dark:bg-[#1E293B]"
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
              className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl dark:border-[#334155] dark:bg-[#111827]"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                  Fiche produit
                </h3>
                <button
                  type="button"
                  onClick={() => setEditProduct(null)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-sm text-[#475569]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>Fermer</span>
                </button>
              </div>

              {/* Sélecteur photo studio + import */}
              <div>
                <span className="mb-2 block text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Photo du plat (galerie studio ou import)
                </span>
                <div className="mb-2.5 h-36 w-full overflow-hidden rounded-xl border border-[#E2E8F0] dark:border-[#334155]">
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
                    className="flex h-12 flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-[10px] font-semibold text-[#475569] hover:border-[#0F172A] dark:border-[#554A3C] dark:bg-[#1E293B] dark:text-[#94A3B8]"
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
                  className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm dark:border-[#334155] dark:bg-[#1E293B]"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">Description</label>
                <input
                  type="text"
                  placeholder="Ingrédients ou détails..."
                  value={editProduct.description}
                  onChange={(e) => setEditProduct({ ...editProduct, description: e.target.value })}
                  className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm dark:border-[#334155] dark:bg-[#1E293B]"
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
                    className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono-num text-sm font-bold dark:border-[#334155] dark:bg-[#1E293B]"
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
                    className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono-num text-sm dark:border-[#334155] dark:bg-[#1E293B]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium">Catégorie</label>
                {db.categories.length > 0 && (
                  <select
                    value={editProduct.categoryId}
                    onChange={(e) => setEditProduct({ ...editProduct, categoryId: e.target.value })}
                    className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm dark:border-[#334155] dark:bg-[#1E293B]"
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
                    className="min-h-[42px] flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#334155] dark:bg-[#1E293B]"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCategoryInline}
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold hover:bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#1E293B]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Créer</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-2 text-sm sm:grid-cols-3">
                <label className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] px-3 py-2.5 dark:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={editProduct.resellable}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, resellable: e.target.checked })
                    }
                  />
                  <span>Revendable</span>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] px-3 py-2.5 dark:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={editProduct.trackStock}
                    onChange={(e) =>
                      setEditProduct({ ...editProduct, trackStock: e.target.checked })
                    }
                  />
                  <span>Suivi stock</span>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] px-3 py-2.5 dark:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={editProduct.active}
                    onChange={(e) => setEditProduct({ ...editProduct, active: e.target.checked })}
                  />
                  <span>Actif en vente</span>
                </label>
              </div>
              <motion.button
                type="submit"
                whileTap={{ scale: 0.98 }}
                className="min-h-[52px] w-full rounded-xl px-4 text-sm font-bold text-white shadow-md"
                style={{ backgroundColor: brand }}
              >
                Enregistrer le plat
              </motion.button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
