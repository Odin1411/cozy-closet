import type { Board, Category, Gallery, Item, ItemStatus, Job, Outfit, Wardrobe } from './types';

export const API: string = import.meta.env.VITE_API ?? 'http://127.0.0.1:8000';
export const mediaUrl = (p?: string | null) => (p ? `${API}/media/${p}` : '');

/** The AI models, as named in 🧠 AI models (for "model missing" messages). */
export const MODEL_NAMES = {
  refine: 'Cut-outs (SAM 2.1)',
  naming: 'Autofill (SmolVLM-500M)',
  outfit_names: 'Outfit names (Qwen3-VL-2B)',
  dream: 'Dream up (SD-Turbo)',
} as const;

/** A friendly message for a failed AI feature: "Model missing: …" when the backend says its model
 *  isn't downloaded (503), otherwise `fallback`. */
export function aiError(e: unknown, model: keyof typeof MODEL_NAMES, fallback: string): string {
  return String(e).includes('503')
    ? `Model missing: download “${MODEL_NAMES[model]}” in 🧠 AI models at the top.`
    : fallback;
}

async function j<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isJson = typeof init.body === 'string';
  const r = await fetch(API + path, {
    ...init,
    headers: isJson ? { 'Content-Type': 'application/json', ...init.headers } : init.headers,
  });
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json() as Promise<T>;
}
const body = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) });

/** ✨ Autofill result. Every field is optional: one that came back unusable is left out. */
export interface Suggestion { name?: string; category?: Category; color?: string }

/** Someone whose face can go on the mannequin's head. */
export interface Person {
  id: number; name: string; face_path: string | null; head_scale: number;
  // their mannequin's body (1 = the default dress form)
  skin_color: string; shoulder_width: number; waist_width: number; hip_width: number; height: number;
}
/** Slider ranges for the mannequin body; keep in sync with BODY_LIMITS in backend/app/main.py. */
export const BODY_LIMITS = { shoulder_width: [0.75, 1.35], waist_width: [0.7, 1.4], hip_width: [0.75, 1.4], height: [0.85, 1.15] } as const;
export type PersonPatch = Partial<Pick<Person, 'name' | 'head_scale' | 'skin_color' | 'shoulder_width' | 'waist_width' | 'hip_width' | 'height'>>;
export const HEAD_SCALE = { min: 0.6, max: 2 }; // keep in sync with backend/app/main.py

/** One AI model and its download progress (bytes). */
export interface ModelInfo {
  key: string;
  label: string;
  feature: string;
  state: 'missing' | 'queued' | 'downloading' | 'installed' | 'error';
  done: number;
  total: number;
  error: string | null;
  packages_ok: boolean;
  packages: string[];
}

export const api = {
  wardrobes: () => j<Wardrobe[]>('/wardrobes'),
  createWardrobe: (name: string) => j<Wardrobe>('/wardrobes', body('POST', { name })),
  renameWardrobe: (id: number, name: string) => j<Wardrobe>(`/wardrobes/${id}`, body('PATCH', { name })),
  /** How much is in a wardrobe: { items, outfits, plans, galleries, groups }. */
  wardrobeCounts: (id: number) => j<Record<string, number>>(`/wardrobes/${id}/counts`),
  /** Deletes everything in it too. Refused for your last wardrobe. */
  deleteWardrobe: (id: number) => j<{ ok: boolean }>(`/wardrobes/${id}`, { method: 'DELETE' }),

  /** All clothes, every wardrobe (outfits and plans can mix them; the closet shows one wardrobe). */
  items: () => j<Item[]>('/items'),
  upload: (fd: FormData) => j<Item>('/items/upload', { method: 'POST', body: fd }),
  /** Redo the picture: {} = auto cut-out, points = click refine, keep_background = the whole photo again. */
  recut: (id: number, req: { points?: { x: number; y: number; label: number }[]; keep_background?: boolean }) =>
    j<Item>(`/items/${id}/recut`, body('POST', req)),
  updateItem: (id: number, patch: Partial<Item>) => j<Item>(`/items/${id}`, body('PATCH', patch)),
  deleteItem: (id: number) => j<{ ok: boolean }>(`/items/${id}`, { method: 'DELETE' }),
  /** ✨ Autofill: ask the vision model for a name, category and colour. Saves nothing. */
  suggest: (id: number) => j<Suggestion>(`/items/${id}/suggest`, { method: 'POST' }),

  // plans, outfits and galleries are shared by all wardrobes
  boards: () => j<Board[]>('/boards'),
  saveBoard: (b: Board) => (b.id ? j<Board>(`/boards/${b.id}`, body('PUT', b)) : j<Board>('/boards', body('POST', b))),
  deleteBoard: (id: number) => j<{ ok: boolean }>(`/boards/${id}`, { method: 'DELETE' }),

  outfits: () => j<Outfit[]>('/outfits'),
  /** Deletes the outfit; it also leaves every gallery it was in. */
  deleteOutfit: (id: number) => j<{ ok: boolean }>(`/outfits/${id}`, { method: 'DELETE' }),
  saveOutfit: (o: Outfit) => (o.id ? j<Outfit>(`/outfits/${o.id}`, body('PUT', o)) : j<Outfit>('/outfits', body('POST', o))),
  galleries: () => j<Gallery[]>('/galleries'),
  saveGallery: (g: Gallery) => (g.id ? j<Gallery>(`/galleries/${g.id}`, body('PUT', g)) : j<Gallery>('/galleries', body('POST', g))),
  deleteGallery: (id: number) => j<{ ok: boolean }>(`/galleries/${id}`, { method: 'DELETE' }),
  /** ✨ A few name ideas for an outfit from its pieces (saved or not). 503 = the model isn't installed. */
  suggestOutfitNames: (itemIds: number[]) => j<{ names: string[] }>('/outfits/suggest-names', body('POST', { item_ids: itemIds })),

  generate: (req: { wardrobe_id: number; prompt: string; category: Category; status?: ItemStatus; seed?: number }) =>
    j<Job<Item>>('/generate', body('POST', req)),
  job: <T,>(id: string) => j<Job<T>>(`/jobs/${id}`),

  /** People whose faces can go on the mannequin's head (optional). */
  people: () => j<Person[]>('/people'),
  createPerson: (name: string) => j<Person>('/people', body('POST', { name })),
  updatePerson: (id: number, patch: PersonPatch) => j<Person>(`/people/${id}`, body('PATCH', patch)),
  deletePerson: (id: number) => j<{ ok: boolean }>(`/people/${id}`, { method: 'DELETE' }),
  setFace: (id: number, png: Blob) => {
    const fd = new FormData();
    fd.append('file', png, 'face.png');
    return j<Person>(`/people/${id}/face`, { method: 'POST', body: fd });
  },
  deleteFace: (id: number) => j<Person>(`/people/${id}/face`, { method: 'DELETE' }),

  /** Download a picture from a web address through the backend (sites often block the page itself). */
  fetchImage: async (url: string): Promise<File | null> => {
    const r = await fetch(`${API}/fetch-image?url=${encodeURIComponent(url)}`);
    if (!r.ok) return null;
    const blob = await r.blob();
    return blob.type.startsWith('image/') ? new File([blob], 'pasted-image', { type: blob.type }) : null;
  },

  /** The picture on the computer's clipboard, read by the backend (null if there's none). */
  clipboardImage: async (): Promise<File | null> => {
    const r = await fetch(`${API}/clipboard-image`);
    if (r.status !== 200) return null;
    return new File([await r.blob()], 'pasted-image.png', { type: 'image/png' });
  },

  /** 🎨 Your own outfit backgrounds (paths under the media folder, newest first). */
  backgrounds: () => j<string[]>('/backgrounds'),
  uploadBackground: (file: Blob) => {
    const fd = new FormData();
    fd.append('file', file, 'background');
    return j<{ path: string }>('/backgrounds', { method: 'POST', body: fd });
  },
  deleteBackground: (path: string) => j<{ ok: boolean }>(`/backgrounds?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),

  /** 📷 Keep a photo in ~/.cozy-closet/saved outfits (named after `name`, never overwriting). */
  savePhoto: (png: Blob, name: string) => {
    const fd = new FormData();
    fd.append('file', png, 'photo.png');
    fd.append('name', name);
    return j<{ file: string; folder: string }>('/photos', { method: 'POST', body: fd });
  },
  /** Show the saved-photos folder in Explorer / Finder. */
  openPhotosFolder: () => j<{ ok: boolean }>('/photos/open-folder', { method: 'POST' }),

  models: () => j<ModelInfo[]>('/models'),
  /** Delete a downloaded model from this computer; returns the bytes freed and the new list. */
  deleteModel: (key: string) => j<{ freed: number; models: ModelInfo[] }>(`/models/${key}`, { method: 'DELETE' }),
  downloadModels: (keys?: string[]) => j<ModelInfo[]>('/models/download', body('POST', { keys: keys ?? null })),
};

/** Poll a background job (✨ dream up) until it finishes. */
export async function waitForJob<T>(id: string, everyMs = 1500): Promise<T> {
  for (;;) {
    const job = await api.job<T>(id);
    if (job.status === 'done') return job.result as T;
    if (job.status === 'error') throw new Error(job.error);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
