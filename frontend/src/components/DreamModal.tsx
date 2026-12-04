import { useState } from 'react';
import { aiError, api, waitForJob } from '../api';
import { CATEGORIES, STATUSES } from '../constants';
import { useCloset } from '../store';
import type { Category, Item, ItemStatus } from '../types';
import { PointRefiner } from './PointRefiner';
import { Thinking } from './Thinking';

/** Text -> new garment (diffusion) -> saved to the Closet or Wishlist with a ✨ star, background and all;
 *  then click it to cut it out with SAM 2 points (PointRefiner, saved as you go).
 *  Every dream is kept; "don't keep" deletes the one you're looking at. */
export function DreamModal({ onClose }: { onClose: () => void }) {
  const { wardrobeId, upsertItem, removeItem, statusFilter } = useCloset();
  const [status, setStatus] = useState<ItemStatus>(statusFilter);
  const [prompt, setPrompt] = useState('');
  const [category, setCategory] = useState<Category>('top');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Item | null>(null);

  const dream = async () => {
    if (!wardrobeId || !prompt) return;
    setBusy(true);
    try {
      const job = await api.generate({ wardrobe_id: wardrobeId, prompt, category, status });
      const it = await waitForJob<Item>(job.id);
      setResult(it);
      upsertItem(it);
    } catch (err) {
      alert(aiError(err, 'dream', `Couldn't dream that up: ${err}`));
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!result) return;
    await api.deleteItem(result.id);
    removeItem(result.id);
    setResult(null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal${result ? ' dream-cut' : ''}`} onClick={(e) => e.stopPropagation()}>
        <h2>✨ Dream up a piece</h2>
        <div className="form-grid">
          <textarea rows={3} placeholder="e.g. cropped cream cable-knit cardigan with pearl buttons"
            value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.emoji} {c.label}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as ItemStatus)} title="where the dreamed item goes">
            {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </div>
        {result && (
          <>
            <PointRefiner item={result} onUpdated={(it) => { setResult(it); upsertItem(it); }} />
            <p className="small dream-saved">✨ <b>{result.name}</b> is in your {STATUSES.find((s) => s.key === result.status)?.label}</p>
          </>
        )}
        <div className="modal-actions">
          {result && <button className="pill ghost" onClick={discard}>🗑 don’t keep</button>}
          <button className="pill ghost" onClick={onClose}>{result ? 'done ♡' : 'close'}</button>
          <button className={`pill sparkle${busy ? ' ai-busy' : ''}`} disabled={busy || !prompt} onClick={dream}>{busy ? <Thinking label="dreaming" /> : result ? 'dream another' : 'dream'}</button>
        </div>
      </div>
    </div>
  );
}
