import { useEffect, useState } from 'react';
import { api, mediaUrl } from '../api';
import { CATEGORIES, STATUSES } from '../constants';
import { useCloset } from '../store';
import type { Item } from '../types';
import { PointRefiner } from './PointRefiner';
import { Thinking } from './Thinking';

/** Item card: edit fields, ✨ suggest a name, move between closet/wishlist/to-buy. */
export function ItemDetail({ item }: { item: Item }) {
  const { select, upsertItem, removeItem, wardrobes } = useCloset();
  const [draft, setDraft] = useState<Item>(item);
  const [tagText, setTagText] = useState(item.tags.join(', '));
  const [suggesting, setSuggesting] = useState(false);
  const [suggestNote, setSuggestNote] = useState('');
  const [cutting, setCutting] = useState<'' | 'cut' | 'keep'>('');
  const [picture, setPicture] = useState(item.cutout_path);
  const [refining, setRefining] = useState(false); // 🎯 SAM 2 point editor open

  // Reset the form only when a *different* item is opened: a new cut-out of this item
  // must not throw away unsaved edits.
  useEffect(() => {
    setDraft(item); setTagText(item.tags.join(', ')); setSuggestNote(''); setPicture(item.cutout_path); setRefining(false);
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** ✂️ Remove the background now (e.g. after "➕ just add"), or go back to the whole photo. */
  const recut = async (keepBackground: boolean) => {
    setCutting(keepBackground ? 'keep' : 'cut');
    setSuggestNote('');
    try {
      const it = await api.recut(item.id, keepBackground ? { keep_background: true } : {});
      setPicture(it.cutout_path);
      upsertItem(it); // closet + table show the new picture straight away
    } catch (e) {
      setSuggestNote(`couldn’t ${keepBackground ? 'restore the photo' : 'cut it out'}: ${e}`);
    } finally {
      setCutting('');
    }
  };

  const set = <K extends keyof Item>(k: K, v: Item[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const parseTags = (s: string) => [...new Set(s.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];

  /** ✨ Fill the draft with the model's ideas. Nothing is saved until "save". */
  const suggest = async () => {
    setSuggesting(true);
    setSuggestNote('');
    try {
      const s = await api.suggest(item.id);
      if (s.name) set('name', s.name);
      if (s.category) set('category', s.category);
      if (s.color) set('color', s.color);
      setSuggestNote(s.name || s.category || s.color ? '✨ filled in — edit anything, then press save' : 'no suggestion this time');
    } catch (e) {
      setSuggestNote(String(e).includes('503') ? 'autofill needs the AI model: use “⬇️ AI models” at the top' : 'couldn’t autofill');
    } finally {
      setSuggesting(false);
    }
  };

  const save = async () => {
    const { name, category, color, status, price, shop_url, notes, wardrobe_id } = draft;
    const it = await api.updateItem(item.id, { name, category, color, status, price, shop_url, notes, wardrobe_id, tags: parseTags(tagText) });
    upsertItem(it); // moved to another wardrobe too: it just shows up in that wardrobe's closet
    select(null);
  };

  return (
    <div className="modal-backdrop" onClick={() => select(null)}>
      <div className={`modal detail${refining ? ' refining' : ''}`} onClick={(e) => e.stopPropagation()}>
        {refining ? (
          <PointRefiner item={{ ...item, cutout_path: picture }}
            onUpdated={(it) => { setPicture(it.cutout_path); upsertItem(it); }} />
        ) : (
          <div className="checker" style={{ position: 'relative' }}>
            <img src={mediaUrl(picture)} alt={item.name} style={{ opacity: cutting ? 0.4 : 1 }} />
            {item.ai_generated && <span className="ai-star" title="dreamed up with AI">✨</span>}
          </div>
        )}
        {item.original_path && (
          <div className="picture-actions">
            {refining ? (
              <button className="pill" onClick={() => setRefining(false)}>done refining ♡</button>
            ) : (
              <>
                <button className={`pill${cutting === 'cut' ? ' ai-busy' : ''}`} disabled={!!cutting} onClick={() => recut(false)}>
                  {cutting === 'cut' ? <Thinking icon="✂️" label="snipping" /> : '✂️ cut it out'}
                </button>
                <button className="pill" disabled={!!cutting} onClick={() => setRefining(true)}
                  title="click on the photo to tell the AI what to keep and what to remove">
                  🎯 refine with points
                </button>
                <button className="pill ghost" disabled={!!cutting} onClick={() => recut(true)}
                  title="use the whole original photo again, background and all">
                  {cutting === 'keep' ? 'restoring…' : '🖼️ keep background'}
                </button>
              </>
            )}
          </div>
        )}
        <div className="form-grid">
          <div className="name-row">
            <input value={draft.name} onChange={(e) => set('name', e.target.value)} />
            <button className={`sparkle-btn${suggesting ? ' ai-busy' : ''}`} title="✨ autofill name, category and colour" disabled={suggesting} onClick={suggest}>
              {suggesting ? <Thinking /> : '✨'}
            </button>
          </div>
          <select value={draft.category} onChange={(e) => set('category', e.target.value as Item['category'])}>
            {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.emoji} {c.label}</option>)}
          </select>
          <input placeholder="colour" value={draft.color ?? ''} onChange={(e) => set('color', e.target.value)} />
          <select value={draft.status} onChange={(e) => set('status', e.target.value as Item['status'])}>
            {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <select value={draft.wardrobe_id} onChange={(e) => set('wardrobe_id', Number(e.target.value))}>
            {wardrobes.map((w) => <option key={w.id} value={w.id}>🚪 {w.name}</option>)}
          </select>
          {draft.status !== 'owned' && (
            <>
              <input type="number" placeholder="price" value={draft.price ?? ''} onChange={(e) => set('price', e.target.value ? Number(e.target.value) : null)} />
              <input placeholder="shop link" value={draft.shop_url ?? ''} onChange={(e) => set('shop_url', e.target.value || null)} />
            </>
          )}
          <input className="tags-input" placeholder="tags, comma separated" value={tagText} onChange={(e) => setTagText(e.target.value)} />
          {suggestNote && <p className="small suggest-note">{suggestNote}</p>}
          <textarea rows={2} placeholder="notes" value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>


        <div className="modal-actions">
          <button className="pill danger" onClick={async () => { if (confirm('Delete this item?')) { await api.deleteItem(item.id); removeItem(item.id); } }}>delete</button>
          {item.status !== 'owned' && <button className="pill" onClick={() => set('status', 'owned')}>🛍️ I bought it!</button>}
          <button className="pill" onClick={save}>save</button>
        </div>
      </div>
    </div>
  );
}
