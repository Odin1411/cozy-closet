import type { Category, ItemStatus } from './types';

export const CATEGORIES: { key: Category; label: string; emoji: string }[] = [
  { key: 'top', label: 'Tops', emoji: '👚' },
  { key: 'bottom', label: 'Bottoms', emoji: '👖' },
  { key: 'dress', label: 'Dresses', emoji: '👗' },
  { key: 'outerwear', label: 'Outerwear', emoji: '🧥' },
  { key: 'shoes', label: 'Shoes', emoji: '👟' },
  { key: 'bag', label: 'Bags', emoji: '👜' },
  { key: 'accessory', label: 'Accessories', emoji: '🎀' },
];

export const STATUSES: { key: ItemStatus; label: string }[] = [
  { key: 'owned', label: '👗 Closet' },
  { key: 'wishlist', label: '💖 Wishlist' },
];

/**
 * Where each category sits on the mannequin, in % of the 300×540 dress-form box:
 * centre-x, top-y, width, stacking order.
 */
export const SLOTS: Record<Category, { x: number; y: number; w: number; z: number }> = {
  shoes:     { x: 50, y: 86, w: 34, z: 1 },
  bottom:    { x: 50, y: 39, w: 42, z: 2 },
  dress:     { x: 50, y: 15, w: 50, z: 3 },
  top:       { x: 50, y: 15, w: 46, z: 4 },
  outerwear: { x: 50, y: 14, w: 54, z: 5 },
  bag:       { x: 78, y: 40, w: 26, z: 6 },
  accessory: { x: 50, y: 2,  w: 24, z: 7 },
};

