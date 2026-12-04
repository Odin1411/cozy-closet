import { useMemo } from 'react';
import { create } from 'zustand';
import { api, HEAD_SCALE, type Person, type PersonPatch } from './api';
import type { Category, Item, ItemStatus, Wardrobe } from './types';

interface ClosetState {
  wardrobes: Wardrobe[];
  wardrobeId: number | null;
  /** Clothes of EVERY wardrobe (outfits and plans can mix them). The closet filters by wardrobeId. */
  items: Item[];
  statusFilter: ItemStatus;
  categoryFilter: Category | 'all';
  selected: Item | null;
  /** "Put this item on the mannequin" from elsewhere (e.g. dragged off the planning table).
   *  `n` changes every time, so dressing the same item twice still fires. */
  dressRequest: { itemId: number; n: number } | null;
  /** "Lay this item on the planning table here" (screen pixels), from a wardrobe drag. */
  placeRequest: { itemId: number; x: number; y: number; n: number } | null;
  /** People whose faces can go on the mannequin, and whose face is shown (remembered locally). */
  people: Person[];
  personId: number | null;
  peopleOpen: boolean; // the 👥 People overlay
  galleryOpen: boolean; // the 🖼️ Gallery overlay
  /** Where the mannequin stands: on the right (default) or next to the wardrobe. Remembered locally. */
  mannequinSide: 'left' | 'right';
  /** "Put this saved outfit on the mannequin" (picked in the gallery). `n` as in dressRequest. */
  outfitRequest: { outfitId: number; n: number } | null;
  /** "This saved outfit was deleted" (from the gallery), so the mannequin stops pointing at it. */
  outfitGone: { outfitId: number; n: number } | null;
  /** "This saved outfit got a new name" (✎ in the gallery): the mannequin shows it if it's wearing it. */
  outfitRenamed: { outfitId: number; name: string; n: number } | null;

  load: () => Promise<void>;
  loadPeople: () => Promise<void>;
  setPersonId: (id: number | null) => void;
  upsertPerson: (p: Person) => void;
  removePerson: (id: number) => void;
  setHeadScale: (id: number, s: number) => void;
  /** Change a person right away (the mannequin follows live) and save once the changes settle. */
  tweakPerson: (id: number, patch: PersonPatch) => void;
  setPeopleOpen: (open: boolean) => void;
  setGalleryOpen: (open: boolean) => void;
  setMannequinSide: (side: 'left' | 'right') => void;
  wearOutfit: (outfitId: number) => void;
  forgetOutfit: (outfitId: number) => void;
  renamedOutfit: (outfitId: number, name: string) => void;
  dress: (itemId: number) => void;
  place: (itemId: number, x: number, y: number) => void;
  setWardrobe: (id: number) => Promise<void>;
  addWardrobe: (name: string) => Promise<void>;
  renameWardrobe: (id: number, name: string) => Promise<void>;
  /** Delete a wardrobe and everything in it; if it was open, the first other one opens. */
  deleteWardrobe: (id: number) => Promise<void>;
  setStatusFilter: (s: ItemStatus) => void;
  setCategoryFilter: (c: Category | 'all') => void;
  select: (it: Item | null) => void;
  upsertItem: (it: Item) => void;
  removeItem: (id: number) => void;
}

const PERSON_KEY = 'cozy-person'; // localStorage: whose face the mannequin shows
const SIDE_KEY = 'cozy-mannequin-side'; // localStorage: mannequin on the left or the right
const saveTimers: Record<number, number> = {};
const pending: Record<number, PersonPatch> = {};

export const useCloset = create<ClosetState>((set, get) => ({
  wardrobes: [],
  wardrobeId: null,
  items: [],
  statusFilter: 'owned',
  categoryFilter: 'all',
  selected: null,
  dressRequest: null,
  placeRequest: null,
  people: [],
  personId: Number(localStorage.getItem(PERSON_KEY)) || null,
  peopleOpen: false,
  galleryOpen: false,
  mannequinSide: localStorage.getItem(SIDE_KEY) === 'left' ? 'left' : 'right',
  outfitRequest: null,
  outfitGone: null,
  outfitRenamed: null,

  loadPeople: async () => {
    const people = await api.people();
    // keep the remembered person if they still exist; otherwise show the first one (or nobody)
    set((s) => ({ people, personId: s.personId && people.some((p) => p.id === s.personId) ? s.personId : people[0]?.id ?? null }));
  },
  setPersonId: (personId) => {
    if (personId) localStorage.setItem(PERSON_KEY, String(personId)); else localStorage.removeItem(PERSON_KEY);
    set({ personId });
  },
  upsertPerson: (p) => set((s) => ({
    people: s.people.some((x) => x.id === p.id) ? s.people.map((x) => (x.id === p.id ? p : x)) : [...s.people, p],
  })),
  removePerson: (id) => {
    const people = get().people.filter((p) => p.id !== id);
    set({ people });
    if (get().personId === id) get().setPersonId(people[0]?.id ?? null);
  },
  setHeadScale: (id, scale) => {
    get().tweakPerson(id, { head_scale: Math.round(Math.min(HEAD_SCALE.max, Math.max(HEAD_SCALE.min, scale)) * 1000) / 1000 });
  },
  tweakPerson: (id, patch) => {
    set((s) => ({ people: s.people.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
    // sliders fire many events: collect them and save once it settles (per person)
    pending[id] = { ...pending[id], ...patch };
    window.clearTimeout(saveTimers[id]);
    saveTimers[id] = window.setTimeout(() => {
      const p = pending[id];
      delete pending[id];
      api.updatePerson(id, p).catch(() => {});
    }, 400);
  },
  setPeopleOpen: (peopleOpen) => set({ peopleOpen }),
  setGalleryOpen: (galleryOpen) => set({ galleryOpen }),
  setMannequinSide: (mannequinSide) => { localStorage.setItem(SIDE_KEY, mannequinSide); set({ mannequinSide }); },
  wearOutfit: (outfitId) => set((s) => ({ outfitRequest: { outfitId, n: (s.outfitRequest?.n ?? 0) + 1 } })),
  forgetOutfit: (outfitId) => set((s) => ({ outfitGone: { outfitId, n: (s.outfitGone?.n ?? 0) + 1 } })),
  renamedOutfit: (outfitId, name) => set((s) => ({ outfitRenamed: { outfitId, name, n: (s.outfitRenamed?.n ?? 0) + 1 } })),

  dress: (itemId) => set((s) => ({ dressRequest: { itemId, n: (s.dressRequest?.n ?? 0) + 1 } })),
  place: (itemId, x, y) => set((s) => ({ placeRequest: { itemId, x, y, n: (s.placeRequest?.n ?? 0) + 1 } })),
  load: async () => {
    const [ws, items] = await Promise.all([api.wardrobes(), api.items()]);
    set({ wardrobes: ws, items });
    if (ws.length) await get().setWardrobe(ws[0].id);
  },
  /** Switch which wardrobe the closet shows. The mannequin and the table keep what's on them. */
  setWardrobe: async (id) => {
    set({ wardrobeId: id, selected: null });
  },
  addWardrobe: async (name) => {
    const w = await api.createWardrobe(name);
    set((s) => ({ wardrobes: [...s.wardrobes, w] }));
    await get().setWardrobe(w.id);
  },
  renameWardrobe: async (id, name) => {
    const w = await api.renameWardrobe(id, name);
    set((s) => ({ wardrobes: s.wardrobes.map((x) => (x.id === id ? w : x)) }));
  },
  deleteWardrobe: async (id) => {
    await api.deleteWardrobe(id);
    const wardrobes = get().wardrobes.filter((w) => w.id !== id);
    set((s) => ({ wardrobes, items: s.items.filter((i) => i.wardrobe_id !== id) })); // its clothes went with it
    if (get().wardrobeId === id && wardrobes.length) await get().setWardrobe(wardrobes[0].id);
  },
  setStatusFilter: (statusFilter) => set({ statusFilter }),
  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),
  select: (selected) => set({ selected }),
  upsertItem: (it) =>
    set((s) => ({
      items: s.items.some((i) => i.id === it.id) ? s.items.map((i) => (i.id === it.id ? it : i)) : [it, ...s.items],
      selected: s.selected?.id === it.id ? it : s.selected,
    })),
  removeItem: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id), selected: null })),
}));

/** Lookup helper used by the table and mannequin. */
export const useItemMap = () => {
  const items = useCloset((s) => s.items);
  return useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
};
