// Catalogue des visuels studio locaux et utilitaire de compression d'image pour l'upload.
// Les fichiers sont copiés dans dist/src/assets/ lors du build par Vite.

import type { Product } from '../core/types';

export const HERO_SHOWCASE_IMAGE = '/src/assets/images/hero_grill_showcase_1797894322188.jpg';

export interface StudioDishPreset {
  id: string;
  label: string;
  url: string;
  iconKey: Product['iconKey'];
  accentTone: Product['accentTone'];
}

export const STUDIO_DISH_IMAGES: StudioDishPreset[] = [
  {
    id: 'burger',
    label: 'Smash Burger',
    url: '/src/assets/images/dish_smash_burger_1797894321646.jpg',
    iconKey: 'burger',
    accentTone: 'orange',
  },
  {
    id: 'chicken',
    label: 'Poulet braisé',
    url: '/src/assets/images/dish_grilled_chicken_1797894322447.jpg',
    iconKey: 'chicken',
    accentTone: 'espresso',
  },
  {
    id: 'tacos',
    label: 'Tacos grillé',
    url: '/src/assets/images/dish_crispy_tacos_1797894323526.jpg',
    iconKey: 'wrap',
    accentTone: 'amber',
  },
  {
    id: 'fries',
    label: 'Frites & Alloco',
    url: '/src/assets/images/dish_golden_fries_1797894323261.jpg',
    iconKey: 'fries',
    accentTone: 'cream',
  },
  {
    id: 'bissap',
    label: 'Bissap glacé',
    url: '/src/assets/images/dish_hibiscus_drink_1797894322833.jpg',
    iconKey: 'drink',
    accentTone: 'terracotta',
  },
];

// Compresse une image importée par l'utilisateur en Data URL légère pour la persistance locale.
export function fileToCompressedDataUrl(file: File, maxDimension = 900, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format d’image non pris en charge.'));
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(reader.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}
