import { useEffect, useState } from 'react';
import { aiError, api, mediaUrl } from '../api';
import { CATEGORIES, STATUSES } from '../constants';
import { PointRefiner } from './PointRefiner';
import { useCloset } from '../store';
import type { Category, Item, ItemStatus } from '../types';
import { Thinking } from './Thinking';
import { STICKER_MIME } from './StickerTray';


/** First image in a paste/drop (works for screenshots, "Copy image" in a browser, and files copied in Explorer). */
export function imageFrom(data: DataTransfer | null): File | null {
  if (!data) return null;
  for (const f of Array.from(data.files)) if (f.type.startsWith('image/')) return f;
  for (const it of Array.from(data.items)) {
    if (it.kind === 'file' && it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) return f;
    }
  }
  return null;
}

/** Read a picture straight from the system clipboard (async Clipboard API). Used when the paste
 *  event itself doesn't carry one. The browser may ask once to allow clipboard access. */
export async function imageFromSystemClipboard(): Promise<File | null> {
  try {
    if (!navigator.clipboard?.read) return null;
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const t = item.types.find((x) => x.startsWith('image/'));
      if (t) return new File([await item.getType(t)], 'pasted-image', { type: t });
    }
  } catch {
    // not allowed / nothing readable
  }
  return null;
}

/** Everything a Ctrl+V can give us, best first: the picture in the paste event, the picture on the
 *  system clipboard, a picture the copied HTML / text points to (fetched by the backend), or, when
 *  the browser saw nothing at all, the clipboard as the backend reads it from Windows itself.
 *  `textBox`: the paste is aimed at a text field, so plain text should paste normally. */
export async function imageFromPaste(data: DataTransfer | null, textBox: boolean): Promise<File | null> {
  const hasText = !!data?.getData('text/plain');
  let f = imageFrom(data);
  if (!f && !textBox) f = await imageFromSystemClipboard();
  if (!f && !textBox) f = await imageFromClipboardText(data);
  if (!f && !hasText) { try { f = await api.clipboardImage(); } catch { f = null; } }
  return f;
}

/** A clipboard without the picture itself: websites often copy a bit of HTML (<img src="…">) or just
 *  the picture's address. Fetch the picture from there; null if there's none or it can't be had. */
export async function imageFromClipboardText(data: DataTransfer | null): Promise<File | null> {
  if (!data) return null;
  const html = data.getData('text/html');
  const text = data.getData('text/plain').trim();
  const uri = data.getData('text/uri-list').split(/\r?\n/).find((l) => l && !l.startsWith('#'))?.trim() ?? '';
  const src = (html && new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src'))
    || (/^https?:\/\/\S+$/i.test(uri) ? uri : '')
    || (/^https?:\/\/\S+$/i.test(text) ? text : '');
  if (!src) return null;
  if (src.startsWith('data:image/')) {
    try { const b = await (await fetch(src)).blob(); return new File([b], 'pasted-image', { type: b.type }); } catch { return null; }
  }
  try { return await api.fetchImage(src); } catch { return null; } // the backend downloads it (no CORS)
}

/** A picture dragged in: a file (Explorer, desktop) or a picture dragged from a web page in Chrome
 *  (comes as its address / a bit of HTML; the backend downloads it). */
export async function imageFromDrop(data: DataTransfer | null): Promise<File | null> {
  return imageFrom(data) ?? (await imageFromClipboardText(data));
}


/** Drags that are a picture from outside the app (not our own stickers / clothes). */
export function isOutsidePictureDrag(data: DataTransfer | null): boolean {
  const t = Array.from(data?.types ?? []);
  return !t.includes(STICKER_MIME) && (t.includes('Files') || t.includes('text/uri-list') || t.includes('text/html'));
}

/** Shown when a Ctrl+V finds nothing: Chrome's "Copy image" sometimes copies nothing at all. */
export const NO_PICTURE_NOTE = 'No picture on the clipboard';

/**
 * Step 1: pick a photo, then "➕ just add" (keep the background) or "✂️ cut it out".
 * Step 2: name / category / colour, typed or filled by "✨ autofill" (editable), then save.
 *         For cut-outs, click the original to refine with SAM 2 (PointRefiner).
 */
export function AddItemModal({ onClose, initialFile = null }: { onClose: () => void; initialFile?: File | null }) {
  const { wardrobeId, statusFilter, upsertItem } = useCloset();
  const [file, setFile] = useState<File | null>(initialFile);
  const [preview, setPreview] = useState<string>('');
  const [status, setStatus] = useState<ItemStatus>(statusFilter);
  const [item, setItem] = useState<Item | null>(null);
  const [kept, setKept] = useState(false); // ➕ "just add": photo kept with its background
  const [busy, setBusy] = useState<'' | 'adding' | 'cutting' | 'autofill' | 'saving'>('');
  // step 2 form
  const [name, setName] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [color, setColor] = useState('');
  const [note, setNote] = useState('');

   // Ctrl+V while the dialog is open replaces the photo (only before it's been cut out)
  useEffect(() => {
    if (item) return;
    const onPaste = async (e: ClipboardEvent) => {
      const textBox = !!(e.target as HTMLElement).closest?.('input,textarea');
      if (imageFrom(e.clipboardData)) e.preventDefault();
      const f = await imageFromPaste(e.clipboardData, textBox);
      if (f) { setFile(f); setNote(''); }
      else if (!textBox) setNote(NO_PICTURE_NOTE);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [item]);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  /** Step 1 -> 2. keepBackground = ➕ "just add" (no cut-out). */
  const upload = async (keepBackground: boolean) => {
    if (!file || !wardrobeId) return;
    setBusy(keepBackground ? 'adding' : 'cutting');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('wardrobe_id', String(wardrobeId));
    fd.append('status', status);
    fd.append('keep_background', String(keepBackground));
    try {
      const it = await api.upload(fd);
      setItem(it);
      setKept(keepBackground);
      upsertItem(it);
    } catch (e) {
      setNote(aiError(e, 'refine', `Couldn’t add it: ${e}`) + (String(e).includes('503') ? ' Or use ➕ just add.' : ''));
    } finally {
      setBusy('');
    }
  };

  /** ✨ Fill the form from the picture; everything stays editable until "save". */
  const autofill = async () => {
    if (!item) return;
    setBusy('autofill');
    setNote('');
    try {
      const s = await api.suggest(item.id);
      if (s.name) setName(s.name);
      if (s.category) setCategory(s.category);
      if (s.color) setColor(s.color);
      if (!s.name && !s.category && !s.color) setNote('No suggestion this time. Fill it in yourself ♡');
    } catch (e) {
      setNote(aiError(e, 'naming', 'Couldn’t autofill. Fill it in yourself ♡'));
    } finally {
      setBusy('');
    }
  };

  /** Everything is optional: what's left empty keeps what the item got when it was added
   *  ("New item", in Tops), and can be filled in later from its card. */
  const save = async () => {
    if (!item) return;
    setBusy('saving');
    try {
      const it = await api.updateItem(item.id, {
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(category ? { category } : {}),
        color: color.trim(),
      });
      upsertItem(it);
      onClose();
    } catch (e) {
      setNote(`Couldn’t save: ${e}`);
      setBusy('');
    }
  };

  const canSave = !busy;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{item ? 'Looking good?' : 'Add something lovely'}</h2>

        {!item ? (
          <>
            <label className="dropzone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => { e.preventDefault(); const f = await imageFromDrop(e.dataTransfer); if (f) { setFile(f); setNote(''); } else setNote('Couldn’t get that picture 🤔 try saving it and choosing the file'); }}>
              {preview ? <img src={preview} alt="" /> : <span>📷 choose, drop, or <b>Ctrl+V</b> a photo</span>}
              <input type="file" accept="image/*" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <div className="form-grid">
              <select value={status} onChange={(e) => setStatus(e.target.value as ItemStatus)}>
                {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>
            {note && <p className="small model-error">{note}</p>}
            <div className="modal-actions">
              <button className="pill ghost" onClick={onClose}>cancel</button>
              <button className="pill" disabled={!file || !!busy} onClick={() => upload(true)}
                title="keep the photo as it is, background and all">
                {busy === 'adding' ? 'adding…' : '➕ just add'}
              </button>
              <button className={`pill${busy === 'cutting' ? ' ai-busy' : ''}`} disabled={!file || !!busy} onClick={() => upload(false)}>
                {busy === 'cutting' ? <Thinking icon="✂️" label="snipping" /> : '✂️ cut it out'}
              </button>
            </div>
          </>
        ) : (
          <>
            {kept ? (
              <div className="checker kept"><img src={mediaUrl(item.cutout_path)} alt={name || 'new item'} /></div>
            ) : (
              <PointRefiner item={item} onUpdated={(it) => { setItem(it); upsertItem(it); }} />
            )}

            <div className="details-head">
              <b>Details</b>
              <button className={`pill sparkle${busy === 'autofill' ? ' ai-busy' : ''}`} disabled={!!busy} onClick={autofill}>
                {busy === 'autofill' ? <Thinking label="looking" /> : '✨ autofill'}
              </button>
            </div>
            <div className="form-grid">
              <input className="span-2" placeholder="name" value={name} onChange={(e) => setName(e.target.value)} />
              <select value={category} onChange={(e) => setCategory(e.target.value as Category | '')}>
                <option value="" disabled>category…</option>
                {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.emoji} {c.label}</option>)}
              </select>
              <input placeholder="colour" value={color} onChange={(e) => setColor(e.target.value)} />
            </div>
            {note && <p className="small model-error">{note}</p>}

            <div className="modal-actions">
              <button className="pill" disabled={!canSave} onClick={save}
                title={name.trim() && category ? '' : 'you can fill in the rest later from its card'}>
                {busy === 'saving' ? 'saving…' : 'save ♡'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
