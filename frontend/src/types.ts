export type Category = 'top' | 'bottom' | 'dress' | 'outerwear' | 'shoes' | 'bag' | 'accessory';
export type ItemStatus = 'owned' | 'wishlist';

export interface Wardrobe { id: number; name: string; theme: string }

export interface Item {
  id: number;
  wardrobe_id: number;
  name: string;
  category: Category;
  status: ItemStatus;
  original_path: string | null;
  cutout_path: string | null;
  ai_generated: boolean;   // ✨ dreamed up (shown with a star on the card)
  color: string;           // colour name ("cream"), from ✨ autofill or typed
  color_hex: string | null;
  tags: string[];
  price: number | null;
  shop_url: string | null;
  notes: string;
}

/** Something lying on the planning table: a piece of clothing (`item_id`), an emoji sticker (`emoji`) or a
 *  saved person's face (`person_id`). No `kind` = clothing (plans saved before stickers). `uid` lets the
 *  same thing appear twice. */
export interface Placement {
  uid: string; kind?: 'item' | 'sticker' | 'face'; item_id?: number; emoji?: string; person_id?: number;
  x: number; y: number; scale: number; rotation: number; z: number;
  flip?: boolean; // mirrored left↔right
}
export interface Board { id?: number; wardrobe_id: number; name: string; placements: Placement[] }

/** An item on the mannequin; dx/dy (px) and scale are the user's manual nudges. */
export interface OutfitLayer { uid?: string; item_id: number; slot: Category; dx: number; dy: number; scale: number; rotation?: number /* degrees, 0 when missing */; flip?: boolean /* mirrored left↔right */; z?: number /* stacking: higher = in front */ }
/** `background`: backdrop in the gallery and on photos, a key of OUTFIT_BACKGROUNDS ("" or missing = the mint rug). */
export interface Outfit { id?: number; wardrobe_id: number; name: string; layers: OutfitLayer[]; background?: string }

/** A named collection of saved outfits. An outfit can be in several galleries. */
export interface Gallery { id?: number; wardrobe_id: number; name: string; outfit_ids: number[] }

export interface Job<T = any> { id: string; status: 'queued' | 'running' | 'done' | 'error'; result?: T; error?: string }
