import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { api, mediaUrl } from '../api';
import { SLOTS } from '../constants';
import { useCloset, useItemMap } from '../store';
import type { Gallery, Outfit, OutfitLayer } from '../types';
import { bodyOf, DressForm, FEET_ORIGIN } from './DressForm';
import { TABLE_BACKGROUNDS } from './TableBackground';

/** The mannequin's box is always 300 × 540 px; garments are placed in % of it plus px nudges. */
export const FORM_W = 300;
export const FORM_H = 540;

/** Backdrops for an outfit in the gallery and on photos. The mint rug (like under the mannequin)
 *  is the default; the rest are the planning table's backgrounds. */
export const OUTFIT_BACKGROUNDS: { key: string; label: string; css: string }[] = [
  { key: '', label: 'Mint rug', css: 'radial-gradient(circle at 50% 64%, #bfe3d0 0 46%, #fff 47%)' },
  ...TABLE_BACKGROUNDS,
];
/** Your own picture as a background: the key is "img:" + its path in the media folder. */
const OWN = 'img:';
export const outfitBgCss = (key?: string | null) =>
  key?.startsWith(OWN)
    ? `center / cover no-repeat url("${mediaUrl(key.slice(OWN.length))}"), #fdf6ee`
    : (OUTFIT_BACKGROUNDS.find((b) => b.key === (key ?? '')) ?? OUTFIT_BACKGROUNDS[0]).css;

/** 🎨 button + little panel to pick an outfit's backdrop (on the mannequin, in the gallery, on photos):
 *  the ready-made ones, or your own pictures (uploaded once, then there for every outfit). */
export function OutfitBackgroundPicker({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState<string[]>([]); // your uploaded backgrounds (media paths)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  // close when clicking anywhere else
  useEffect(() => {
    if (!open) return;
    api.backgrounds().then(setOwn).catch(() => {});
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const upload = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    setBusy(true);
    setError('');
    try {
      const { path } = await api.uploadBackground(file);
      setOwn((o) => [path, ...o]);
      onChange(OWN + path);
    } catch {
      setError('Couldn’t use that picture — try another one.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (path: string) => {
    if (!confirm('Remove this background? Outfits that use it go back to the mint rug.')) return;
    await api.deleteBackground(path);
    setOwn((o) => o.filter((p) => p !== path));
    if (value === OWN + path) onChange('');
  };

  const label = value.startsWith(OWN) ? 'Your picture'
    : (OUTFIT_BACKGROUNDS.find((b) => b.key === value) ?? OUTFIT_BACKGROUNDS[0]).label + (value === '' ? ' (default)' : '');
  return (
    <div className="bg-picker" ref={box}>
      <button className={`pill${open ? ' on' : ''}`} title={`background: ${label}`} onClick={() => setOpen((o) => !o)}>🎨</button>
      {open && (
        <div className="bg-panel">
          <b>Outfit background</b>
          <div className="bg-swatches">
            {OUTFIT_BACKGROUNDS.map((b) => (
              <button key={b.key || 'rug'} title={b.label} aria-label={b.label} style={{ background: b.css }}
                className={`bg-swatch${value === b.key ? ' on' : ''}`} onClick={() => onChange(b.key)} />
            ))}
          </div>
          {own.length > 0 && <>
            <span className="small">Your pictures</span>
            <div className="bg-swatches">
              {own.map((p) => (
                <div key={p} className="own-bg">
                  <button title="your picture" aria-label="your picture" style={{ background: outfitBgCss(OWN + p) }}
                    className={`bg-swatch${value === OWN + p ? ' on' : ''}`} onClick={() => onChange(OWN + p)} />
                  <button className="own-bg-x" title="remove this background" onClick={() => remove(p)}>✕</button>
                </div>
              ))}
            </div>
          </>}
          <label className={`pill ghost bg-own${busy ? ' busy' : ''}`}>
            {busy ? 'adding…' : '🖼️ your own picture'}
            <input type="file" accept="image/*" hidden disabled={busy}
              onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {error && <p className="small model-error">{error}</p>}
          <span className="small">{label}</span>
        </div>
      )}
    </div>
  );
}

/** ⇆ A flipped garment: only the picture is mirrored (the handles around it stay put). */
export const flipStyle = (layer: OutfitLayer): CSSProperties | undefined => (layer.flip ? { transform: 'scaleX(-1)' } : undefined);

/** Where a garment sits on the dress form (shared by the mannequin and the gallery thumbnails). */
export const layerStyle = (layer: OutfitLayer): CSSProperties => {
  const s = SLOTS[layer.slot];
  const w = s.w * layer.scale; // % of the form box
  return {
    left: `${s.x - w / 2}%`, top: `${s.y}%`, width: `${w}%`,
    transform: `translate(${layer.dx}px, ${layer.dy}px) rotate(${layer.rotation ?? 0}deg)`,
  };
};

/** A still, shrunk copy of the mannequin wearing `outfit`, on whoever is chosen in 👥 People.
 *  It lays the outfit out at full size and scales the whole thing down, so it looks exactly
 *  like it did on the mannequin. */
export function OutfitThumb({ outfit, width = 140 }: { outfit: Outfit; width?: number }) {
  const byId = useItemMap();
  const { people, personId } = useCloset();
  const person = people.find((p) => p.id === personId) ?? null;
  const body = bodyOf(person);
  const clipId = `thumb-clip-${useId().replace(/:/g, '')}`; // every thumbnail needs its own head clip
  const k = width / FORM_W;

  return (
    <div className="outfit-thumb" style={{ width, height: FORM_H * k }}>
      <div className="outfit-thumb-inner" style={{ width: FORM_W, height: FORM_H, transform: `scale(${k})` }}>
        <div className="figure" style={{ transform: `scale(${body.height})`, transformOrigin: FEET_ORIGIN }}>
          <DressForm body={body} faceUrl={person?.face_path ? mediaUrl(person.face_path) : null}
            headScale={person?.head_scale ?? 1} personName={person?.name ?? null} clipId={clipId} />
          {outfit.layers.map((l, i) => {
            const item = byId.get(l.item_id);
            return item ? (
              <div key={l.uid ?? i} className="layer still" style={{ ...layerStyle(l), zIndex: l.z ?? i + 1 }}>
                <img src={mediaUrl(item.cutout_path)} alt={item.name} draggable={false} style={flipStyle(l)} />
              </div>
            ) : null;
          })}
        </div>
      </div>
    </div>
  );
}

/** A gallery's cover: its first outfit as a tiny mannequin (or a frame if it's empty). */
export function GalleryCover({ gallery, outfits }: { gallery: Gallery; outfits: Map<number, Outfit> }) {
  const first = gallery.outfit_ids.map((id) => outfits.get(id)).find(Boolean);
  return <span className="gallery-cover" style={first ? { background: outfitBgCss(first.background) } : undefined}>{first ? <OutfitThumb outfit={first} width={34} /> : '🖼️'}</span>;
}

/** Esc closes a dialog (only while `active`, so a dialog on top can take Esc first). */
export function useEscape(onEscape: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onEscape(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onEscape, active]);
}
