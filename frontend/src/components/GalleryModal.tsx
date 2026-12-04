import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useCloset, useItemMap } from '../store';
import type { Gallery, Outfit } from '../types';
import { GalleryCover, OutfitThumb, outfitBgCss, useEscape } from './OutfitThumb';
import { captureOutfit, PhotoModal } from './PhotoModal';

type Tab = 'all' | number; // "All outfits" or a gallery id

/**
 * 🖼️ Gallery: your saved outfits as little mannequins, two rows that scroll sideways.
 *   left   -> "All outfits" and your galleries (＋ makes a new one)
 *   card   -> click to see it bigger (‹ › to flip through)
 *   👗     -> put it on the mannequin
 *   ↪      -> move it to another gallery (or add it to one, from "All outfits")
 *   🗑     -> take it out of this gallery, or delete the outfit altogether
 *   ✎      -> rename an outfit (on its card or in the big view) or the open gallery
 */
export function GalleryModal({ onClose }: { onClose: () => void }) {
  const wardrobeId = useCloset((s) => s.wardrobeId);
  const wearOutfit = useCloset((s) => s.wearOutfit);
  const forgetOutfit = useCloset((s) => s.forgetOutfit);
  const renamedOutfit = useCloset((s) => s.renamedOutfit);
  const [galleries, setGalleries] = useState<Gallery[]>([]);
  const [outfits, setOutfits] = useState<Outfit[]>([]);
  const [tab, setTab] = useState<Tab>('all');
  const [viewing, setViewing] = useState<number | null>(null); // index in `shown` of the outfit seen bigger
  const [naming, setNaming] = useState(false); // typing a new gallery's name
  const [newName, setNewName] = useState('');
  const [moving, setMoving] = useState<Outfit | null>(null);   // ↪ "move to…" dialog
  const [removing, setRemoving] = useState<Outfit | null>(null); // 🗑 "take out / delete?" dialog
  const row = useRef<HTMLDivElement>(null);
  useEscape(onClose, viewing === null && !moving && !removing); // a dialog on top takes Esc first

  useEffect(() => { // shared by all wardrobes
    api.galleries().then(setGalleries);
    api.outfits().then(setOutfits);
  }, []);

  const byId = new Map(outfits.map((o) => [o.id!, o]));
  const gallery = tab === 'all' ? null : galleries.find((g) => g.id === tab) ?? null;
  // an outfit that has since been deleted simply isn't shown
  const shown = gallery ? gallery.outfit_ids.flatMap((id) => byId.get(id) ?? []) : outfits;
  const columns = Math.ceil(shown.length / 2); // two rows, filled left to right

  // the big view follows the list when an outfit is taken out of it
  useEffect(() => {
    if (viewing !== null && viewing >= shown.length) setViewing(shown.length ? shown.length - 1 : null);
  }, [shown.length, viewing]);

  // a normal mouse wheel scrolls the two rows sideways
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // trackpads already scroll sideways
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [shown.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const store = async (g: Gallery) => {
    const saved = await api.saveGallery(g);
    setGalleries((gs) => (gs.some((x) => x.id === saved.id) ? gs.map((x) => (x.id === saved.id ? saved : x)) : [...gs, saved]));
    return saved;
  };
  const choose = (t: Tab) => { setTab(t); setViewing(null); row.current?.scrollTo({ left: 0 }); };
  const create = async () => {
    if (!naming) return; // Enter already did it (the input's blur comes after)
    const name = newName.trim();
    setNaming(false);
    setNewName('');
    if (!name || !wardrobeId) return;
    const g = await store({ wardrobe_id: wardrobeId, name, outfit_ids: [] });
    choose(g.id!);
  };
  const renameGallery = async (name: string) => { if (gallery) await store({ ...gallery, name }); };
  /** ✎ A new name for a saved outfit (the mannequin shows it too if it's wearing it). */
  const renameOutfit = async (o: Outfit, name: string) => {
    const saved = await api.saveOutfit({ ...o, name });
    setOutfits((os) => os.map((x) => (x.id === saved.id ? saved : x)));
    renamedOutfit(saved.id!, saved.name);
  };
  const remove = async () => {
    if (!gallery?.id || !confirm(`Delete the gallery “${gallery.name}”? The outfits in it stay saved.`)) return;
    await api.deleteGallery(gallery.id);
    setGalleries((gs) => gs.filter((g) => g.id !== gallery.id));
    choose('all');
  };
  const takeOut = (outfitId: number) => gallery && store({ ...gallery, outfit_ids: gallery.outfit_ids.filter((id) => id !== outfitId) });
  const wear = (o: Outfit) => { wearOutfit(o.id!); onClose(); };

  /** ↪ Into another gallery (an existing one, or a new one by name). Out of this one unless `keep`. */
  const moveOutfit = async (o: Outfit, to: number | string, keep: boolean) => {
    const target = typeof to === 'number'
      ? galleries.find((g) => g.id === to)!
      : await store({ wardrobe_id: wardrobeId!, name: to, outfit_ids: [] });
    if (!target.outfit_ids.includes(o.id!)) await store({ ...target, outfit_ids: [...target.outfit_ids, o.id!] });
    if (gallery && !keep) await takeOut(o.id!);
  };
  /** 🗑 For good: out of every gallery too (the backend does that), and off the mannequin's name. */
  const deleteOutfit = async (o: Outfit) => {
    await api.deleteOutfit(o.id!);
    setOutfits((os) => os.filter((x) => x.id !== o.id));
    setGalleries((gs) => gs.map((g) => ({ ...g, outfit_ids: g.outfit_ids.filter((id) => id !== o.id) })));
    forgetOutfit(o.id!);
  };
  // from the big view: close it, the dialog takes over (the outfit may leave this list anyway)
  const askMove = (o: Outfit) => { setViewing(null); setMoving(o); };
  const askRemove = (o: Outfit) => { setViewing(null); setRemoving(o); };
  const big = viewing !== null ? shown[viewing] : undefined;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal gallery-modal" onClick={(e) => e.stopPropagation()}>
        <h2>🖼️ Gallery</h2>
        <div className="gallery-layout">
          <nav className="gallery-list">
            <button className={`gallery-tab${tab === 'all' ? ' on' : ''}`} onClick={() => choose('all')}>
              <span className="gallery-cover">👗</span> All outfits <span className="count">{outfits.length}</span>
            </button>
            {galleries.map((g) => (
              <button key={g.id} className={`gallery-tab${tab === g.id ? ' on' : ''}`} onClick={() => choose(g.id!)}>
                <GalleryCover gallery={g} outfits={byId} />
                <span className="tab-name">{g.name}</span>
                <span className="count">{g.outfit_ids.filter((id) => byId.has(id)).length}</span>
              </button>
            ))}
            {naming ? (
              <input className="new-gallery-input" autoFocus value={newName} placeholder="new gallery name"
                onChange={(e) => setNewName(e.target.value)} onBlur={create}
                onKeyDown={(e) => { if (e.key === 'Enter') create(); if (e.key === 'Escape') { e.stopPropagation(); setNaming(false); setNewName(''); } }} />
            ) : (
              <button className="gallery-tab add" onClick={() => setNaming(true)}>＋ new gallery</button>
            )}
          </nav>

          <div className="gallery-main">
            <div className="gallery-head">
              {gallery ? <InlineName key={gallery.id} value={gallery.name} label="gallery name" onSave={renameGallery} /> : <b>All outfits</b>}
              {gallery && <>
                <button className="pill ghost danger" onClick={remove}>delete gallery</button>
              </>}
            </div>
            {shown.length === 0 ? (
              <p className="empty-gallery">
                {gallery
                  ? 'Nothing here yet ✿ Dress the mannequin and press 🖼️ to save an outfit into this gallery.'
                  : 'No saved outfits yet ✿ Dress the mannequin and press 🖼️ to save one.'}
              </p>
            ) : (
              <div className="outfit-grid" ref={row} style={{ gridTemplateColumns: `repeat(${columns}, var(--card-w))` }}>
                {shown.map((o, i) => (
                  <div key={o.id} className="outfit-card" title="click to see it bigger" style={{ background: outfitBgCss(o.background) }}
                    role="button" tabIndex={0} onClick={() => setViewing(i)} onKeyDown={(e) => e.key === 'Enter' && setViewing(i)}>
                    <OutfitThumb outfit={o} width={116} />
                    <InlineName className="outfit-name" value={o.name} label="outfit name" penOnly onSave={(n) => renameOutfit(o, n)} />
                    <div className="outfit-actions" onClick={(e) => e.stopPropagation()}>
                      <button className="outfit-wear" title="show this outfit on the mannequin" onClick={() => wear(o)}>👗 wear</button>
                      <button className="card-icon" title={gallery ? 'move to another gallery' : 'add to a gallery'}
                        onClick={() => setMoving(o)}>↪</button>
                      <button className="card-icon" title={gallery ? 'take out of this gallery or delete' : 'delete this outfit'}
                        onClick={() => setRemoving(o)}>🗑</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="modal-actions"><button className="pill" onClick={onClose}>close</button></div>

        {big && (
          <OutfitPreview outfit={big} pos={viewing!} total={shown.length} galleryName={gallery?.name ?? null}
            onFlip={(d) => setViewing((v) => ((v ?? 0) + d + shown.length) % shown.length)}
            onRename={(n) => renameOutfit(big, n)}
            onWear={() => wear(big)} onMove={() => askMove(big)} onRemove={() => askRemove(big)} onClose={() => setViewing(null)} />
        )}
        {moving && (
          <MoveOutfitModal outfit={moving} from={gallery} galleries={galleries} outfits={byId}
            onMove={(to, keep) => moveOutfit(moving, to, keep)} onClose={() => setMoving(null)} />
        )}
        {removing && (
          <RemoveOutfitModal outfit={removing} gallery={gallery}
            onTakeOut={() => takeOut(removing.id!)} onDelete={() => deleteOutfit(removing)} onClose={() => setRemoving(null)} />
        )}
      </div>
    </div>
  );
}

/** A name you can click to rename: Enter or clicking away saves, Esc cancels. `penOnly`: only the ✎
 *  starts renaming (on a card, a click on the name opens the outfit as usual). */
function InlineName({ value, label, onSave, className = '', penOnly = false }: {
  value: string; label: string; onSave: (name: string) => Promise<void> | void; className?: string; penOnly?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const done = useRef(false); // Enter saves, then the input's blur must not save again
  const start = (e: React.MouseEvent) => { e.stopPropagation(); setText(value); done.current = false; setEditing(true); };
  const finish = async (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const t = text.trim();
    if (save && t && t !== value) {
      try { await onSave(t); } catch (err) { alert(`Couldn’t rename: ${err}`); }
    }
  };
  if (editing) {
    return (
      <input className={`inline-name ${className}`} autoFocus value={text} maxLength={60} aria-label={label}
        onFocus={(e) => e.target.select()} onClick={(e) => e.stopPropagation()}
        onChange={(e) => setText(e.target.value)} onBlur={() => finish(true)}
        onKeyDown={(e) => {
          e.stopPropagation(); // Enter / arrows mustn't open, flip or close anything around it
          if (e.key === 'Enter') finish(true);
          if (e.key === 'Escape') finish(false);
        }} />
    );
  }
  return (
    <span className={`inline-name-text ${className}`} title={penOnly ? undefined : `click to rename`}
      onClick={penOnly ? undefined : start}>
      {value}
      <button className="rename-pen" title={`rename (${label})`} aria-label={`rename ${label}`} onClick={start}>✎</button>
    </span>
  );
}

/** One outfit, big: ‹ › (or the arrow keys) flip through the gallery, Esc closes. */
function OutfitPreview({ outfit, pos, total, galleryName, onFlip, onRename, onWear, onMove, onRemove, onClose }: {
  outfit: Outfit; pos: number; total: number; galleryName: string | null; onRename: (name: string) => Promise<void>;
  onFlip: (d: -1 | 1) => void; onWear: () => void; onMove: () => void; onRemove: () => void; onClose: () => void;
}) {
  const byId = useItemMap();
  const [photo, setPhoto] = useState<string | null>(null); // 📷 picture waiting to be cropped and saved
  const items = [...new Set(outfit.layers.map((l) => l.item_id))].flatMap((id) => byId.get(id) ?? []);

  useEffect(() => {
    if (photo) return; // the photo dialog has the keys (arrows move its frame)
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('input')) return; // typing a new name: arrows move the cursor
      if (e.key === 'ArrowLeft') onFlip(-1);
      else if (e.key === 'ArrowRight') onFlip(1);
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onFlip, onClose, photo]);

  return (
    <div className="modal-backdrop preview-backdrop" onClick={onClose}>
      <div className="modal outfit-preview" onClick={(e) => e.stopPropagation()}>
        <button className="preview-close" title="close (Esc)" onClick={onClose}>✕</button>
        <div className="preview-stage">
          <button className="preview-arrow" title="previous (←)" disabled={total < 2} onClick={() => onFlip(-1)}>‹</button>
          <div className="preview-doll" style={{ background: outfitBgCss(outfit.background) }}><OutfitThumb outfit={outfit} width={250} /></div>
          <button className="preview-arrow" title="next (→)" disabled={total < 2} onClick={() => onFlip(1)}>›</button>
        </div>
        <h2 className="preview-name"><InlineName key={outfit.id} value={outfit.name} label="outfit name" onSave={onRename} /></h2>
        <p className="small preview-pos">{pos + 1} / {total}{galleryName ? ` in “${galleryName}”` : ''}</p>
        {items.length > 0 && (
          <ul className="preview-items">
            {items.map((it) => <li key={it.id}>{it.name || it.category}</li>)}
          </ul>
        )}
        <div className="modal-actions preview-actions">
          <button className="pill ghost danger" title={galleryName ? 'take out of this gallery or delete' : 'delete this outfit'}
            onClick={onRemove}>🗑</button>
          <button className="pill" title={galleryName ? 'move to another gallery' : 'add to a gallery'} onClick={onMove}>↪ move</button>
          <button className="pill" title="save a photo of this outfit to your computer"
            onClick={async () => setPhoto(await captureOutfit(outfit).catch((err) => { alert(`Couldn’t take the photo: ${err}`); return null; }))}>📷</button>
          <button className="pill sparkle" onClick={onWear}>👗 Put it on the mannequin</button>
        </div>
        {photo && <PhotoModal src={photo} fileName={outfit.name} title="📷 Photo of your outfit" onClose={() => setPhoto(null)} />}
      </div>
    </div>
  );
}

/** ↪ Move an outfit into another gallery (or a new one). From "All outfits" it just adds it. */
function MoveOutfitModal({ outfit, from, galleries, outfits, onMove, onClose }: {
  outfit: Outfit; from: Gallery | null; galleries: Gallery[]; outfits: Map<number, Outfit>;
  onMove: (to: number | string, keep: boolean) => Promise<void>; onClose: () => void;
}) {
  const others = galleries.filter((g) => g.id !== from?.id);
  const [choice, setChoice] = useState<number | 'new' | null>(others.length ? null : 'new');
  const [newName, setNewName] = useState('');
  const [keep, setKeep] = useState(false); // also stay in the gallery it's in now
  const [busy, setBusy] = useState(false);
  useEscape(onClose);

  const to = choice === 'new' ? newName.trim() : choice;
  const ready = (choice === 'new' ? !!newName.trim() : choice !== null) && !busy;
  const verb = from && !keep ? 'Move' : 'Add';
  const targetName = choice === 'new' ? newName.trim() : others.find((g) => g.id === choice)?.name;
  const go = async () => {
    if (!ready || to === null) return;
    setBusy(true);
    try { await onMove(to, keep); onClose(); }
    catch (err) { alert(`Couldn’t move it: ${err}`); setBusy(false); }
  };

  return (
    <div className="modal-backdrop confirm-backdrop" onClick={onClose}>
      <div className="modal move-modal" onClick={(e) => e.stopPropagation()}>
        <h2>↪ {from ? 'Move' : 'Add'} “{outfit.name}” to…</h2>
        <div className="gallery-choices">
          {others.map((g) => {
            const n = g.outfit_ids.filter((id) => outfits.has(id)).length;
            const there = g.outfit_ids.includes(outfit.id!);
            return (
              <button key={g.id} className={`gallery-choice${choice === g.id ? ' on' : ''}`} onClick={() => setChoice(g.id!)}>
                <GalleryCover gallery={g} outfits={outfits} />
                <span className="choice-text"><b>{g.name}</b><small>{there ? 'it’s in here' : `${n} outfit${n === 1 ? '' : 's'}`}</small></span>
              </button>
            );
          })}
          <div className={`gallery-choice new${choice === 'new' ? ' on' : ''}`} onClick={() => setChoice('new')}>
            <span className="gallery-cover add">＋</span>
            {choice === 'new' ? (
              <input className="new-gallery-input" autoFocus value={newName} placeholder="new gallery name"
                onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
            ) : <span className="choice-text"><b>New gallery</b><small>start a fresh one</small></span>}
          </div>
        </div>
        {from && (
          <label className="keep-copy">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            also keep it in “{from.name}”
          </label>
        )}
        <div className="modal-actions">
          <button className="pill ghost" onClick={onClose}>cancel</button>
          <button className="pill sparkle" disabled={!ready} onClick={go}>
            {busy ? 'moving…' : targetName ? `${verb} to “${targetName}”` : verb}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 🗑 In a gallery: take the outfit out of it (it stays saved) or delete it altogether.
 *  In "All outfits": delete it. The clothes themselves always stay in the wardrobe. */
function RemoveOutfitModal({ outfit, gallery, onTakeOut, onDelete, onClose }: {
  outfit: Outfit; gallery: Gallery | null;
  onTakeOut: () => Promise<unknown> | null; onDelete: () => Promise<void>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const run = async (action: () => Promise<unknown> | null) => {
    setBusy(true);
    try { await action(); onClose(); }
    catch (err) { alert(String(err)); setBusy(false); }
  };
  return (
    <div className="modal-backdrop confirm-backdrop" onClick={onClose}>
      <div className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{gallery ? `Remove “${outfit.name}”?` : `Delete “${outfit.name}”?`}</h2>
        {gallery ? (
          <>
            <p><b>Take it out</b> of “{gallery.name}” and it stays saved (in “All outfits” and its other galleries).</p>
            <p><b>Delete</b> it and it’s gone from every gallery. Your clothes stay in the wardrobe.</p>
          </>
        ) : (
          <p>It’s removed from every gallery. Your clothes stay in the wardrobe. This can’t be undone.</p>
        )}
        <div className="modal-actions">
          <button className="pill ghost" onClick={onClose} autoFocus>cancel</button>
          {gallery && <button className="pill" disabled={busy} onClick={() => run(onTakeOut)}>take out of “{gallery.name}”</button>}
          <button className="pill danger-solid" disabled={busy} onClick={() => run(onDelete)}>🗑 delete outfit</button>
        </div>
      </div>
    </div>
  );
}
