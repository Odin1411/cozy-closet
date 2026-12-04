import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { toPng } from 'html-to-image';
import { api } from '../api';
import type { Outfit } from '../types';
import { FORM_W, OutfitThumb, outfitBgCss, useEscape } from './OutfitThumb';

/** A piece of the page as a PNG (data URL), at 2× for crisp photos. Pictures in it must have loaded,
 *  or they come out empty. */
export async function nodeToPng(node: HTMLElement): Promise<string> {
  await Promise.all([...node.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
  return toPng(node, { pixelRatio: 2, skipFonts: true });
}

const SHOT_W = 440; // an outfit photo: the 300 × 540 mannequin with some backdrop around it to crop
const SHOT_H = 640;

/** 📷 a photo of an outfit on the mannequin, on its own background. Drawn off-screen, so what's
 *  selected on the real mannequin (handles, outlines) doesn't show. */
export async function captureOutfit(outfit: Outfit): Promise<string> {
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; left: -10000px; top: 0;';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(
      <div className="outfit-shot" style={{ width: SHOT_W, height: SHOT_H, background: outfitBgCss(outfit.background) }}>
        <OutfitThumb outfit={outfit} width={FORM_W} />
      </div>,
    ));
    return await nodeToPng(host.firstElementChild as HTMLElement);
  } finally {
    root.unmount();
    host.remove();
  }
}

type Crop = { x: number; y: number; w: number; h: number }; // in the picture's own pixels
type Corner = 'nw' | 'ne' | 'sw' | 'se';
const ASPECTS: { label: string; ratio: number | null }[] = [
  { label: 'Free', ratio: null }, { label: 'Square', ratio: 1 }, { label: '4:5', ratio: 4 / 5 },
  { label: '3:4', ratio: 3 / 4 }, { label: '9:16', ratio: 9 / 16 }, { label: '16:9', ratio: 16 / 9 },
];
const VIEW_W = 620; // the picture is shown at most this big in the dialog
const VIEW_H = 430;
const MIN = 40;     // smallest crop, picture pixels
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 📷 Save a picture to the computer, cropped: drag the frame to place it, drag its corners to
 * size it, pick a shape (square, 4:5 …). Arrow keys nudge the frame (shift: further).
 */
export function PhotoModal({ src, fileName, title = '📷 Save a photo', onClose }: {
  src: string; fileName: string; title?: string; onClose: () => void;
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, w: 0, h: 0 });
  const [aspect, setAspect] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null); // file name, once it's in "saved outfits"
  const drag = useRef<{ mode: 'move' | Corner; px: number; py: number; c: Crop } | null>(null);
  useEscape(onClose);

  useEffect(() => {
    const i = new Image();
    i.onload = () => { setImg(i); setCrop({ x: 0, y: 0, w: i.naturalWidth, h: i.naturalHeight }); };
    i.src = src;
  }, [src]);

  const W = img?.naturalWidth ?? 1;
  const H = img?.naturalHeight ?? 1;
  const k = Math.min(VIEW_W / W, VIEW_H / H); // picture px -> screen px

  /** The biggest frame of this shape, kept where the current frame is. */
  const fitShape = (ratio: number | null, c: Crop): Crop => {
    if (!ratio) return c;
    const w = Math.min(W, H * ratio), h = w / ratio;
    return { x: clamp(c.x + c.w / 2 - w / 2, 0, W - w), y: clamp(c.y + c.h / 2 - h / 2, 0, H - h), w, h };
  };
  const chooseShape = (ratio: number | null) => { setAspect(ratio); setCrop((c) => fitShape(ratio, c)); };

  const moveTo = (c0: Crop, dx: number, dy: number): Crop =>
    ({ ...c0, x: clamp(c0.x + dx, 0, W - c0.w), y: clamp(c0.y + dy, 0, H - c0.h) });

  /** Drag one corner; the opposite corner stays put. With a shape chosen, the frame keeps it. */
  const resize = (corner: Corner, c0: Crop, dx: number, dy: number): Crop => {
    const left = corner.includes('w'), top = corner.includes('n');
    const ax = left ? c0.x + c0.w : c0.x; // the corner that stays put
    const ay = top ? c0.y + c0.h : c0.y;
    const px = clamp((left ? c0.x : c0.x + c0.w) + dx, 0, W);
    const py = clamp((top ? c0.y : c0.y + c0.h) + dy, 0, H);
    const roomW = left ? ax : W - ax, roomH = top ? ay : H - ay;
    let w = Math.max(MIN, left ? ax - px : px - ax);
    let h = Math.max(MIN, top ? ay - py : py - ay);
    if (aspect) {
      w = Math.min(Math.max(w, h * aspect), roomW, roomH * aspect);
      h = w / aspect;
    } else {
      w = Math.min(w, roomW);
      h = Math.min(h, roomH);
    }
    return { x: left ? ax - w : ax, y: top ? ay - h : ay, w, h };
  };

  const start = (mode: 'move' | Corner) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { mode, px: e.clientX, py: e.clientY, c: crop };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.px) / k, dy = (e.clientY - d.py) / k;
    setCrop(d.mode === 'move' ? moveTo(d.c, dx, dy) : resize(d.mode, d.c, dx, dy));
  };
  const stop = () => { drag.current = null; };

  // arrow keys nudge the frame
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = (e.shiftKey ? 20 : 4) / k;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      e.preventDefault();
      setCrop((c) => moveTo(c, d[0], d[1]));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  /** What's inside the frame, as its own picture. */
  const cropped = () => {
    const c = document.createElement('canvas');
    c.width = Math.round(crop.w);
    c.height = Math.round(crop.h);
    c.getContext('2d')!.drawImage(img!, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
    return c;
  };

  /** 💾 into ~/.cozy-closet/saved outfits (the backend picks a free name like "Cosy Sunday (2).png"). */
  const save = async () => {
    if (!img) return;
    setBusy(true);
    try {
      const png = await new Promise<Blob>((ok, fail) => cropped().toBlob((b) => (b ? ok(b) : fail(new Error('no picture'))), 'image/png'));
      setSaved((await api.savePhoto(png, fileName || 'outfit')).file);
    } catch (err) {
      alert(`Couldn’t save the photo: ${err}`);
    } finally {
      setBusy(false);
    }
  };

  /** The browser's own download (to your Downloads folder), for when you want it somewhere else. */
  const download = () => {
    if (!img) return;
    const a = document.createElement('a');
    a.href = cropped().toDataURL('image/png');
    a.download = `${fileName.replace(/[\\/:*?"<>|]+/g, '_') || 'cozy-closet'}.png`;
    a.click();
    onClose();
  };

  if (saved) {
    return (
      <div className="modal-backdrop photo-backdrop" onClick={onClose}>
        <div className="modal photo-modal" onClick={(e) => e.stopPropagation()}>
          <div className="saved-note">
            <span className="saved-check">✓</span>
            <p>Saved as <b>{saved}</b></p>
            <p className="small">in your <b>saved outfits</b> folder (Cozy Closet’s folder → saved outfits)</p>
          </div>
          <div className="modal-actions photo-saved-actions">
            <button className="pill" onClick={() => api.openPhotosFolder().catch(() => alert('Couldn’t open the folder.'))}>📂 Open folder</button>
            <button className="pill sparkle" onClick={onClose}>done</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop photo-backdrop" onClick={onClose}>
      <div className="modal photo-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="crop-shapes">
          {ASPECTS.map((a) => (
            <button key={a.label} className={`pill${aspect === a.ratio ? ' on' : ''}`} onClick={() => chooseShape(a.ratio)}>{a.label}</button>
          ))}
          <button className="pill ghost" onClick={() => { setAspect(null); setCrop({ x: 0, y: 0, w: W, h: H }); }}>whole picture</button>
        </div>

        <div className="crop-area">
          {img ? (
            <div className="crop-stage" style={{ width: W * k, height: H * k }} onPointerMove={onMove} onPointerUp={stop}>
              <img src={src} alt="" draggable={false} />
              <div className="crop-box" onPointerDown={start('move')}
                style={{ left: crop.x * k, top: crop.y * k, width: crop.w * k, height: crop.h * k }}>
                {(['nw', 'ne', 'sw', 'se'] as const).map((c) => (
                  <span key={c} className={`crop-handle ${c}`} onPointerDown={start(c)} />
                ))}
              </div>
            </div>
          ) : <p className="small">developing your photo…</p>}
        </div>
        <p className="small crop-tip">
          Drag the frame to move it · drag a corner to resize · arrow keys nudge · {Math.round(crop.w)} × {Math.round(crop.h)} px
        </p>

        <div className="modal-actions">
          <button className="pill ghost" onClick={onClose}>cancel</button>
          <button className="pill ghost" disabled={!img} onClick={download} title="save it with the browser instead (your Downloads folder)">download instead</button>
          <button className="pill sparkle" disabled={!img || busy} onClick={save} title="saved in Cozy Closet’s “saved outfits” folder">
            {busy ? 'saving…' : '💾 Save to “saved outfits”'}
          </button>
        </div>
      </div>
    </div>
  );
}
