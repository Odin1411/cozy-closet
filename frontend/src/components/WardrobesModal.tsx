import { useState } from 'react';
import { api } from '../api';
import { useCloset } from '../store';
import type { Wardrobe } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { useEscape } from './OutfitThumb';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * 👗 Wardrobes: make a new one, switch, rename (✎) or delete (🗑) one.
 * Deleting takes everything in it along, so it says what first. Your last wardrobe stays.
 */
export function WardrobesModal({ onClose }: { onClose: () => void }) {
  const { wardrobes, wardrobeId, setWardrobe, addWardrobe, renameWardrobe, deleteWardrobe } = useCloset();
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [deleting, setDeleting] = useState<{ w: Wardrobe; counts: Record<string, number> } | null>(null);
  useEscape(onClose, !deleting && editing === null);

  const add = async () => {
    const name = newName.trim();
    if (!name) return;
    await addWardrobe(name); // and switches to it
    onClose();
  };
  const startRename = (w: Wardrobe) => { setEditing(w.id); setEditName(w.name); };
  const finishRename = async () => {
    const id = editing, name = editName.trim();
    setEditing(null);
    if (id !== null && name && name !== wardrobes.find((w) => w.id === id)?.name) await renameWardrobe(id, name);
  };
  const askDelete = async (w: Wardrobe) => setDeleting({ w, counts: await api.wardrobeCounts(w.id) });

  const lostStuff = (c: Record<string, number>) => {
    return c.items ? plural(c.items, 'piece of clothing', 'pieces of clothing') : null;
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wardrobes-modal" onClick={(e) => e.stopPropagation()}>
        <h2>👗 Wardrobes</h2>

        <div className="new-row">
          <input autoFocus value={newName} placeholder="new wardrobe, e.g. Summer"
            onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button className="pill sparkle" disabled={!newName.trim()} onClick={add}>＋ add</button>
        </div>

        <ul className="manage-list">
          {wardrobes.map((w) => (
            <li key={w.id} className={w.id === wardrobeId ? 'on' : ''}>
              {editing === w.id ? (
                <input className="rename-input" autoFocus value={editName} onChange={(e) => setEditName(e.target.value)}
                  onBlur={finishRename}
                  onKeyDown={(e) => { if (e.key === 'Enter') finishRename(); if (e.key === 'Escape') setEditing(null); }} />
              ) : (
                <button className="manage-name" title={w.id === wardrobeId ? 'you’re in this wardrobe' : `open ${w.name}`}
                  onClick={() => { setWardrobe(w.id); onClose(); }}>
                  <span className="dot" />{w.name}{w.id === wardrobeId && <small> · open now</small>}
                </button>
              )}
              <button className="icon-btn" title="rename" onClick={() => startRename(w)}>✎</button>
              <button className="icon-btn danger" disabled={wardrobes.length <= 1}
                title={wardrobes.length <= 1 ? 'you need at least one wardrobe' : `delete ${w.name}`}
                onClick={() => askDelete(w)}>🗑</button>
            </li>
          ))}
        </ul>

        <div className="modal-actions"><button className="pill" onClick={onClose}>close</button></div>

        {deleting && (
          <ConfirmModal title={`Delete “${deleting.w.name}”?`} confirmLabel="delete wardrobe"
            onConfirm={() => deleteWardrobe(deleting.w.id)} onClose={() => setDeleting(null)}>
            <p>
              {lostStuff(deleting.counts)
                ? <>This also deletes its <b>{lostStuff(deleting.counts)}</b>.</>
                : 'It’s empty.'}
            </p>
            {(deleting.counts.outfits_using > 0 || deleting.counts.plans_using > 0) && (
              <p className="small">
                Your saved outfits and plans stay (they’re shared by all wardrobes), but {[
                  deleting.counts.outfits_using && plural(deleting.counts.outfits_using, 'outfit'),
                  deleting.counts.plans_using && plural(deleting.counts.plans_using, 'plan'),
                ].filter(Boolean).join(' and ')} will lose the clothes from this wardrobe.
              </p>
            )}
            <p className="small">This can’t be undone.</p>
          </ConfirmModal>
        )}
      </div>
    </div>
  );
}
