import { useRef } from 'react';
import { mediaUrl } from '../api';
import { CATEGORIES, STATUSES } from '../constants';
import { highlightZone, zoneAt } from '../dropZones';
import type { Item } from '../types';

const TARGETS = ['mannequin', 'table'] as const; // where a wardrobe card can be dropped
const DRAG_START_PX = 6;                          // move this far before a press becomes a drag
import { useCloset } from '../store';

/** The wooden wardrobe: status tabs on top, category "drawers", hanging cut-outs you can drag out. */
export function Closet({ onAdd, onDream }: { onAdd: () => void; onDream: () => void }) {
  const { items, wardrobeId, statusFilter, setStatusFilter, categoryFilter, setCategoryFilter, select, dress, place } = useCloset();
  const justDragged = useRef(false); // a drag that ends on the card mustn't also open it

  /** Pick a card up: a copy of the garment follows the pointer; drop it on the table or mannequin.
   *  Pointer-tracked on purpose (not the browser's drag-and-drop, which goes through the OS). */
  const pickUp = (e: React.PointerEvent, it: Item) => {
    if (e.button !== 0) return;
    // (no preventDefault here: it would stop the click from moving focus, and then Ctrl+V lands in
    // whatever text box had focus. Selection / image dragging are already off via CSS + draggable=false.)
    const start = { x: e.clientX, y: e.clientY };
    let ghost: HTMLImageElement | null = null;
    const move = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_START_PX) return; // still a click
        ghost = document.createElement('img');
        ghost.src = mediaUrl(it.cutout_path);
        ghost.className = 'drag-ghost';
        document.body.appendChild(ghost);
        document.body.classList.add('dragging-item');
      }
      ghost.style.left = `${ev.clientX}px`;
      ghost.style.top = `${ev.clientY}px`;
      const over = zoneAt(ev.clientX, ev.clientY, TARGETS);
      highlightZone(over, TARGETS);
      ghost.classList.toggle('over', !!over);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!ghost) return; // it was a click: onClick opens the card
      ghost.remove();
      document.body.classList.remove('dragging-item');
      highlightZone(null, TARGETS);
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 0);
      if (ev.type === 'pointercancel') return;
      const over = zoneAt(ev.clientX, ev.clientY, TARGETS);
      if (over === 'mannequin') dress(it.id);
      else if (over === 'table') place(it.id, ev.clientX, ev.clientY);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const visible = items.filter( // the store has every wardrobe's clothes: show the open one
    (i) => i.wardrobe_id === wardrobeId && i.status === statusFilter && (categoryFilter === 'all' || i.category === categoryFilter),
  );

  return (
    <section className="closet">
      <div className="closet-crown">
        {STATUSES.map((s) => (
          <button key={s.key} className={`tab ${statusFilter === s.key ? 'on' : ''}`} onClick={() => setStatusFilter(s.key)}>
            {s.label}
          </button>
        ))}
      </div>

      <div className="closet-body">
        <div className="drawers">
          <button className={`drawer ${categoryFilter === 'all' ? 'on' : ''}`} onClick={() => setCategoryFilter('all')}>All</button>
          {CATEGORIES.map((c) => (
            <button key={c.key} title={c.label} className={`drawer ${categoryFilter === c.key ? 'on' : ''}`} onClick={() => setCategoryFilter(c.key)}>
              {c.emoji}
            </button>
          ))}
        </div>

        <div className="rail" />
        <div className="hangers">
          {visible.length === 0 && <p className="empty">Nothing here yet ♡</p>}
          {visible.map((it) => (
            <div
              key={it.id}
              className="garment"
              onPointerDown={(e) => pickUp(e, it)}
              onClick={() => { if (!justDragged.current) select(it); }}
              title={it.name}
            >
              <img src={mediaUrl(it.cutout_path)} alt={it.name} draggable={false} />
              {it.color_hex && <span className="swatch" style={{ background: it.color_hex }} />}
              {it.ai_generated && <span className="ai-star" title="dreamed up with AI">✨</span>}
            </div>
          ))}
        </div>
      </div>

      <div className="closet-feet">
        <button className="pill" onClick={onAdd}>＋ Add item</button>
        <button className="pill sparkle" onClick={onDream}>✨ Dream up</button>
      </div>
    </section>
  );
}
