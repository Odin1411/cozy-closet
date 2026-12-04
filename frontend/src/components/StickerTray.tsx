import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../api';
import { highlightZone, zoneAt } from '../dropZones';
import { useCloset } from '../store';

/** Emoji stickers for the planning table. */
export const STICKERS = [
  '💖', '🎀', '✨', '⭐', '🌸', '🌷', '🦋', '☁️', '🌈', '🍓', '🍒', '☕', '🧸', '💌', '🌙',
  '☀️', '🍀', '🐱', '🐰', '👑', '💎', '🫧', '💅', '👜', '🛍️', '📌', '🏷️', '💭', '❤️', '🔥',
];

/** Marks the browser drags that are ours (so "drop a picture from Chrome" ignores them). */
export const STICKER_MIME = 'application/x-cozy-sticker';
export type StickerDrop = { kind: 'sticker'; emoji: string } | { kind: 'face'; person_id: number };

const canvases = new Map<string, HTMLCanvasElement>();
/** An emoji drawn once onto a canvas, so the table can treat it like any picture (scale, rotate, photo). */
export function emojiCanvas(emoji: string): HTMLCanvasElement {
  let c = canvases.get(emoji);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 160;
    const g = c.getContext('2d')!;
    g.font = '128px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(emoji, 80, 88);
    canvases.set(emoji, c);
  }
  return c;
}

/** A round "face" for someone without a photo: their initial on pink, like in 👥 People. */
export function initialCanvas(name: string): HTMLCanvasElement {
  const key = `initial:${name}`;
  let c = canvases.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 160;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fbd3de';
    g.beginPath(); g.arc(80, 80, 76, 0, Math.PI * 2); g.fill();
    g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke();
    g.fillStyle = '#fff';
    g.font = 'bold 80px Fredoka, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(name.slice(0, 1).toUpperCase(), 80, 86);
    canvases.set(key, c);
  }
  return c;
}

const TARGETS = ['table', 'mannequin'] as const; // a face can go straight onto the mannequin too
const DRAG_START_PX = 6;

/** 🌸 button + tray of stickers and saved people's faces. Drag one onto the table, or click it
 *  to drop it in the middle (`onAdd`; `at` = screen point it was dropped at). A face dropped on
 *  the mannequin goes on its head (`onFace`). */
export function StickerTray({ onAdd, onFace }: {
  onAdd: (s: StickerDrop, at?: { x: number; y: number }) => void; onFace: (person_id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'stickers' | 'faces'>('stickers');
  const { people, setPeopleOpen } = useCloset();
  const box = useRef<HTMLDivElement>(null);
  const justDragged = useRef(false); // a drag mustn't also count as a click

  // close when clicking anywhere else (dragging onto the table keeps it open for the next one)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest?.('.tabletop')) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  /** Pointer-tracked drag (like the wardrobe's; the browser's own drag-and-drop goes through
   *  Windows and can silently do nothing): a copy follows the pointer until it's let go. */
  const pickUp = (s: StickerDrop, look: () => HTMLElement) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY };
    const targets = s.kind === 'face' ? TARGETS : (['table'] as const);
    let ghost: HTMLElement | null = null;
    const move = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_START_PX) return; // still a click
        ghost = look();
        ghost.classList.add('drag-ghost', 'sticker-ghost');
        document.body.appendChild(ghost);
        document.body.classList.add('dragging-item');
      }
      ghost.style.left = `${ev.clientX}px`;
      ghost.style.top = `${ev.clientY}px`;
      const over = zoneAt(ev.clientX, ev.clientY, targets);
      highlightZone(over, targets);
      ghost.classList.toggle('over', !!over);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!ghost) return; // a click: onClick adds it in the middle
      ghost.remove();
      document.body.classList.remove('dragging-item');
      highlightZone(null, targets);
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 0);
      if (ev.type === 'pointercancel') return;
      const over = zoneAt(ev.clientX, ev.clientY, targets);
      if (over === 'table') onAdd(s, { x: ev.clientX, y: ev.clientY });
      else if (over === 'mannequin' && s.kind === 'face') onFace(s.person_id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const click = (s: StickerDrop) => () => { if (!justDragged.current) onAdd(s); };
  const emojiGhost = (emoji: string) => () => { const d = document.createElement('div'); d.textContent = emoji; return d; };
  const faceGhost = (src: string | null, name: string) => () => {
    if (!src) { const d = document.createElement('div'); d.textContent = name.slice(0, 1).toUpperCase(); d.className = 'initial'; return d; }
    const i = document.createElement('img'); i.src = src; return i;
  };

  return (
    <div className="bg-picker sticker-picker" ref={box}>
      <button className={`pill${open ? ' on' : ''}`} title="stickers and faces for the table" onClick={() => setOpen((o) => !o)}>🌸</button>
      {open && (
        <div className="bg-panel sticker-panel">
          <div className="seg">
            <button className={tab === 'stickers' ? 'on' : ''} onClick={() => setTab('stickers')}>🌸 Stickers</button>
            <button className={tab === 'faces' ? 'on' : ''} onClick={() => setTab('faces')}>👥 Faces</button>
          </div>
          {tab === 'stickers' ? (
            <div className="sticker-grid">
              {STICKERS.map((s) => (
                <button key={s} className="sticker" onPointerDown={pickUp({ kind: 'sticker', emoji: s }, emojiGhost(s))}
                  onClick={click({ kind: 'sticker', emoji: s })} title="drag onto the table (or click)">{s}</button>
              ))}
            </div>
          ) : people.length ? (
            <div className="sticker-grid faces">
              {people.map((p) => (
                <button key={p.id} className="sticker face"
                  onPointerDown={pickUp({ kind: 'face', person_id: p.id }, faceGhost(p.face_path ? mediaUrl(p.face_path) : null, p.name))}
                  onClick={click({ kind: 'face', person_id: p.id })} title={`${p.name}: drag onto the table or the mannequin (or click)`}>
                  {p.face_path ? <img src={mediaUrl(p.face_path)} alt={p.name} draggable={false} /> : <span>{p.name.slice(0, 1).toUpperCase()}</span>}
                </button>
              ))}
            </div>
          ) : (
            <p className="small">No faces yet — add people with <button className="link-btn" onClick={() => setPeopleOpen(true)}>👥 People</button>.</p>
          )}
          <span className="small">Drag onto the table, or click to drop it in the middle.{tab === 'faces' && ' Drop a face on the mannequin to wear it.'}</span>
        </div>
      )}
    </div>
  );
}
