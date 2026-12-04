import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl } from '../api';
import { SLOTS } from '../constants';
import { useCloset, useItemMap } from '../store';
import type { Item, Outfit, OutfitLayer } from '../types';
import { bodyOf, DressForm, FEET_ORIGIN } from './DressForm';
import { SaveToGalleryModal } from './SaveToGalleryModal';
import { captureOutfit, PhotoModal } from './PhotoModal';
import { flipStyle, layerStyle, OutfitBackgroundPicker, outfitBgCss } from './OutfitThumb';

const MIN_SCALE = 0.3;
const MAX_SCALE = 3;
const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Is the pointer over the wardrobe? Dropping a garment there takes it off the mannequin. */
const overCloset = (x: number, y: number) => {
  const r = document.querySelector('.closet')?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};
const highlightCloset = (on: boolean) => document.querySelector('.closet')?.classList.toggle('drop-back', on);

/** Centre of an element on screen (for a rotated element the box centre is still its centre). */
const centreOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
};

/** One garment on the dress form. Drag to move; when selected, drag the bottom-right handle to
 *  resize, the ↻ handle (top-right) to rotate — shift snaps the angle to 15° — and click ⇆ (top-left) to flip. */
function LayerImg({ layer, item, zIndex, zoom, selected, onSelect, onChange, onRemove }: {
  layer: OutfitLayer; item: Item; zIndex: number; zoom: number; selected: boolean; onSelect: () => void;
  onChange: (l: OutfitLayer) => void; onRemove: () => void;
}) {
  const drag = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [leaving, setLeaving] = useState(false); // being dragged over the wardrobe
  const resize = useRef<{ cx: number; cy: number; dist: number; scale: number } | null>(null);
  const turn = useRef<{ cx: number; cy: number; start: number; rotation: number } | null>(null);
  const rotation = layer.rotation ?? 0;
  return (
    <div
      className={`layer${selected ? ' selected' : ''}`}
      title="drag to move (onto the wardrobe to take it off) · corner to resize (or scroll) · ↻ to rotate · ⇆ to flip · double-click or Delete to take off"
      style={{ ...layerStyle(layer), zIndex, opacity: leaving ? 0.4 : 1 }}
      onPointerDown={(e) => {
        e.stopPropagation(); // don't deselect via the form box
        onSelect();
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, dx: layer.dx, dy: layer.dy };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        onChange({ ...layer, dx: d.dx + (e.clientX - d.x) / zoom, dy: d.dy + (e.clientY - d.y) / zoom }); // stays under the pointer
        const over = overCloset(e.clientX, e.clientY);
        if (over !== leaving) { setLeaving(over); highlightCloset(over); }
      }}
      onPointerUp={(e) => {
        const wasDragging = !!drag.current;
        drag.current = null;
        if (leaving) { setLeaving(false); highlightCloset(false); }
        if (wasDragging && overCloset(e.clientX, e.clientY)) onRemove(); // dropped on the wardrobe: take it off
      }}
      onWheel={(e) => onChange({ ...layer, scale: clampScale(layer.scale * (e.deltaY < 0 ? 1.05 : 0.95)) })}
      onDoubleClick={onRemove}
    >
      <img src={mediaUrl(item.cutout_path)} alt={item.name} draggable={false} style={flipStyle(layer)} />
      {selected && (
        <>
          <span
            className="resize-handle"
            title="drag to resize"
            onPointerDown={(e) => {
              e.stopPropagation(); // resize, not move
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              const c = centreOf(e.currentTarget.parentElement!);
              resize.current = { ...c, dist: Math.hypot(e.clientX - c.cx, e.clientY - c.cy) || 1, scale: layer.scale };
            }}
            onPointerMove={(e) => {
              const r = resize.current;
              if (!r) return;
              // size follows the pointer's distance from the centre, so it works at any angle
              onChange({ ...layer, scale: clampScale((r.scale * Math.hypot(e.clientX - r.cx, e.clientY - r.cy)) / r.dist) });
            }}
            onPointerUp={(e) => { e.stopPropagation(); resize.current = null; }}
            onDoubleClick={(e) => e.stopPropagation()} // fiddling with a handle mustn't take it off
          />
          <span
            className="rotate-handle"
            title="drag to rotate (shift: 15° steps)"
            onPointerDown={(e) => {
              e.stopPropagation(); // rotate, not move
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              const c = centreOf(e.currentTarget.parentElement!);
              turn.current = { ...c, start: Math.atan2(e.clientY - c.cy, e.clientX - c.cx), rotation };
            }}
            onPointerMove={(e) => {
              const t = turn.current;
              if (!t) return;
              let r = t.rotation + ((Math.atan2(e.clientY - t.cy, e.clientX - t.cx) - t.start) * 180) / Math.PI;
              if (e.shiftKey) r = Math.round(r / 15) * 15;
              onChange({ ...layer, rotation: Math.round(r * 10) / 10 });
            }}
            onPointerUp={(e) => { e.stopPropagation(); turn.current = null; }}
            onDoubleClick={(e) => { e.stopPropagation(); onChange({ ...layer, rotation: 0 }); }} // double-click: straighten
          >↻</span>
          <span
            className="rotate-handle flip-handle"
            role="button"
            title="flip (mirror left ↔ right)"
            onPointerDown={(e) => e.stopPropagation()} // a click, not a move
            onClick={(e) => { e.stopPropagation(); onChange({ ...layer, flip: !layer.flip }); }}
            onDoubleClick={(e) => e.stopPropagation()}
          >⇆</span>
        </>
      )}
    </div>
  );
}

const emptyOutfit = (wardrobe_id: number): Outfit => ({ wardrobe_id, name: '', layers: [] });
/** Every garment needs its own id now that a slot can hold several. Outfits saved before that get one here. */
const withUids = (o: Outfit): Outfit => ({
  ...o,
  // older outfits: give each garment an id and a stacking number that keeps the look they had
  // (slot order, shoes < bottoms < dresses < tops < outerwear…, newer above older)
  layers: o.layers.map((l, i) => ({ ...l, uid: l.uid ?? crypto.randomUUID(), z: l.z ?? SLOTS[l.slot].z * 100 + i })),
});
/** Renumber stacking 1..n in the current order, with `uid` (if given) moved to the very top. */
const restack = (layers: OutfitLayer[], uid?: string): OutfitLayer[] => {
  const order = [...layers].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
  if (uid) order.push(...order.splice(order.findIndex((l) => l.uid === uid), 1));
  const z = new Map(order.map((l, i) => [l.uid, i + 1]));
  return layers.map((l) => ({ ...l, z: z.get(l.uid)! }));
};
const NUDGE = 14; // px: a new garment in an occupied slot is offset so the one underneath stays visible

/** Paper-doll mannequin: instant outfit building. Saved outfits are put back on from the
 *  🖼️ Gallery (👗 wear on a card). */
export function Mannequin() {
  const wardrobeId = useCloset((s) => s.wardrobeId);
  const setGalleryOpen = useCloset((s) => s.setGalleryOpen);
  const { mannequinSide, setMannequinSide } = useCloset();
  const byId = useItemMap();
  const [outfit, setOutfit] = useState<Outfit>(emptyOutfit(0));
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [savingToGallery, setSavingToGallery] = useState(false); // 🖼️ "save to gallery" dialog
  const [photo, setPhoto] = useState<string | null>(null); // 📷 picture waiting to be cropped and saved
  const [snapping, setSnapping] = useState(false);
  const dressRequest = useCloset((s) => s.dressRequest);
  // whose face is on the head lives in the store (👥 People in the header changes it)
  const { people, personId, loadPeople, setHeadScale, setPeopleOpen } = useCloset();
  const person = people.find((p) => p.id === personId) ?? null;
  const body = bodyOf(person); // no person shown = the default dress form
  useEffect(() => { loadPeople().catch(() => {}); }, [loadPeople]);

  // switching wardrobes keeps the outfit on (it can mix clothes from several); a new outfit is
  // recorded under the wardrobe that's open, once there is one
  useEffect(() => {
    if (wardrobeId) setOutfit((o) => (o.wardrobe_id ? o : { ...o, wardrobe_id: wardrobeId }));
  }, [wardrobeId]);

  /** Add a garment on top. Nothing is replaced: several tops, a top over a dress… all fine. The same
   *  garment can go on several times too (each is its own layer, nudged so you see the new one). */
  const putOn = (item: Item) => {
    const slot = item.category;
    const below = outfit.layers.filter((l) => l.slot === slot).length;
    const layer: OutfitLayer = { uid: crypto.randomUUID(), item_id: item.id, slot, dx: below * NUDGE, dy: below * NUDGE, scale: 1 };
    setOutfit((o) => {
      // just below the lowest garment of a higher slot (a new top goes under the jacket), else on top;
      // garments you've clicked to the front stay in front
      const myZ = SLOTS[slot].z;
      const above = o.layers.filter((l) => SLOTS[l.slot].z > myZ).map((l) => l.z ?? 0);
      const z = above.length ? Math.min(...above) - 0.5 : Math.max(0, ...o.layers.map((l) => l.z ?? 0)) + 0.5;
      return { ...o, layers: restack([...o.layers, { ...layer, z }]) };
    });
    setSelectedUid(layer.uid!);
  };

  // dragged here from the wardrobe or the planning table (pointer-tracked, arrives through the store)
  useEffect(() => {
    const item = dressRequest && byId.get(dressRequest.itemId);
    if (item) putOn(item);
  }, [dressRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // 👗 wear in the 🖼️ Gallery: put that saved outfit on (fetched fresh, so it's the latest version)
  const outfitRequest = useCloset((s) => s.outfitRequest);
  useEffect(() => {
    if (!outfitRequest) return;
    api.outfits().then((os) => {
      const o = os.find((x) => x.id === outfitRequest.outfitId);
      if (!o) return;
      setOutfit(withUids(o));
      setSelectedUid(null);
    });
  }, [outfitRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // deleted in the gallery while it's on the mannequin: keep the clothes on, as a new (unsaved) outfit
  const outfitGone = useCloset((s) => s.outfitGone);
  useEffect(() => {
    if (outfitGone && outfit.id === outfitGone.outfitId) setOutfit((o) => ({ ...o, id: undefined, name: '' }));
  }, [outfitGone]); // eslint-disable-line react-hooks/exhaustive-deps
  // renamed in the gallery while it's on the mannequin: show the new name
  const outfitRenamed = useCloset((s) => s.outfitRenamed);
  useEffect(() => {
    if (outfitRenamed && outfit.id === outfitRenamed.outfitId) setOutfit((o) => ({ ...o, name: outfitRenamed.name }));
  }, [outfitRenamed]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLayer = (l: OutfitLayer) => setOutfit((o) => ({ ...o, layers: o.layers.map((x) => (x.uid === l.uid ? l : x)) }));
  /** Clicking a garment puts it on top of all the others (and it stays there). */
  const bringToFront = (uid: string) => setOutfit((o) => {
    const top = Math.max(...o.layers.map((l) => l.z ?? 0));
    return o.layers.find((l) => l.uid === uid)?.z === top ? o : { ...o, layers: restack(o.layers, uid) };
  });
  const removeLayer = (uid: string) => {
    setOutfit((o) => ({ ...o, layers: o.layers.filter((x) => x.uid !== uid) }));
    setSelectedUid((s) => (s === uid ? null : s));
  };

  // Clicking anywhere that isn't a garment (or its handles) hides the box
  useEffect(() => {
    if (!selectedUid) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.layer')) setSelectedUid(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [selectedUid]);

  // Delete / Backspace takes the selected garment off
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selectedUid || (e.target as HTMLElement).closest('input,textarea,select')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') removeLayer(selectedUid);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedUid]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 📷 A photo of the outfit on its background, to crop and save to the computer. */
  const takePhoto = async () => {
    setSelectedUid(null);
    setSnapping(true);
    try { setPhoto(await captureOutfit(outfit)); }
    catch (err) { alert(`Couldn’t take the photo: ${err}`); }
    finally { setSnapping(false); }
  };

  /** The 🖼️ dialog saved the outfit (name and all): carry on editing that saved outfit. */
  const savedToGallery = (saved: Outfit) => {
    setOutfit((o) => ({ ...withUids(saved), layers: o.layers })); // keep our garment ids
  };

  /** Start over with an empty mannequin (the saved outfit, if any, stays as it was saved). */
  const startNew = () => { setOutfit(emptyOutfit(wardrobeId ?? 0)); setSelectedUid(null); };

  return (
    <section className="mannequin-area">
      <div className="toolbar">
        {/* which outfit this is; saved ones come back via 👗 wear in the gallery */}
        <button className="outfit-title" title="open the gallery to wear a saved outfit" onClick={() => setGalleryOpen(true)}>
          {outfit.id ? <>👗 <b>{outfit.name}</b></> : <span className="muted">new outfit</span>}
        </button>
        {(outfit.id || outfit.layers.length > 0) && (
          <button className="pill ghost" onClick={startNew} title="start a new outfit (a saved one stays saved)">Clear</button>
        )}
        <OutfitBackgroundPicker value={outfit.background ?? ''} onChange={(background) => setOutfit((o) => ({ ...o, background }))} />
        <button className="pill" onClick={takePhoto} disabled={snapping || outfit.layers.length === 0} title="save a photo of this outfit to your computer">📷</button>
        <button className="pill" onClick={() => { setSelectedUid(null); setSavingToGallery(true); }} disabled={outfit.layers.length === 0} title="save this outfit to a gallery">🖼️</button>
      </div>

      {/* the chosen 🎨 background; the default is the mint rug the mannequin always stood on */}
      <div className={`rug${outfit.background ? ' backdrop' : ''}`}
        style={outfit.background ? { background: outfitBgCss(outfit.background) } : undefined}>
        <div className="form-box">
          {/* the person's height scales the whole figure, garments included, from the feet up */}
          <div className="figure" style={{ transform: `scale(${body.height})`, transformOrigin: FEET_ORIGIN }}>
            <DressForm body={body} faceUrl={person?.face_path ? mediaUrl(person.face_path) : null} headScale={person?.head_scale ?? 1}
              personName={person?.name ?? null} onHeadClick={() => setPeopleOpen(true)}
              onHeadWheel={(bigger) => person && setHeadScale(person.id, person.head_scale * (bigger ? 1.05 : 1 / 1.05))} />
            {outfit.layers.map((l, i) => {
              const item = byId.get(l.item_id);
              return item ? (
                <LayerImg key={l.uid} layer={l} item={item} zIndex={l.z ?? i + 1} zoom={body.height} selected={selectedUid === l.uid}
                  onSelect={() => { setSelectedUid(l.uid!); bringToFront(l.uid!); }}
                  onChange={setLayer} onRemove={() => removeLayer(l.uid!)} />
              ) : null;
            })}
          </div>
        </div>
      </div>
      <div className="side-switch">
        <button className="pill ghost" onClick={() => setMannequinSide(mannequinSide === 'right' ? 'left' : 'right')}
          title="move the mannequin to the other side of the table">
          {mannequinSide === 'right' ? '⇠ to the left' : 'to the right ⇢'}
        </button>
      </div>
      {photo && <PhotoModal src={photo} fileName={outfit.name || 'outfit'} title="📷 Photo of your outfit" onClose={() => setPhoto(null)} />}
      {savingToGallery && <SaveToGalleryModal outfit={outfit} onClose={() => setSavingToGallery(false)} onSaved={savedToGallery} />}
    </section>
  );
}
