import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Gallery, Outfit } from '../types';
import { GalleryCover, OutfitThumb, outfitBgCss, useEscape } from './OutfitThumb';
import { Thinking } from './Thinking';

/**
 * 🖼️ Save to gallery (from the mannequin): name the outfit, pick ONE gallery (or start a new one
 * right here), Save. Saving stores the outfit too, so an unsaved outfit needs nothing else first.
 */
export function SaveToGalleryModal({ outfit, onClose, onSaved }: {
  outfit: Outfit; onClose: () => void; onSaved: (saved: Outfit) => void;
}) {
  const [name, setName] = useState(outfit.name);
  // worn from the gallery (it's saved already): keep it and save this as a new outfit, or update it
  const [asNew, setAsNew] = useState(true);
  const updating = !!outfit.id && !asNew;
  const background = outfit.background ?? ''; // chosen with 🎨 on the mannequin ('' = the mint rug)
  const [galleries, setGalleries] = useState<Gallery[] | null>(null);
  const [outfits, setOutfits] = useState<Map<number, Outfit>>(new Map()); // for the covers
  const [choice, setChoice] = useState<number | 'new' | null>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null); // "saved to …" for a moment, then it closes
  const [ideas, setIdeas] = useState<string[]>([]); // ✨ name ideas
  const [thinking, setThinking] = useState(false);
  const [ideaNote, setIdeaNote] = useState('');
  useEscape(onClose);

  useEffect(() => {
    api.galleries().then((gs) => {
      setGalleries(gs);
      if (gs.length === 0) setChoice('new'); // nothing to pick yet: go straight to "new gallery"
    });
    api.outfits().then((os) => setOutfits(new Map(os.map((o) => [o.id!, o]))));
  }, []);

  const chosen = typeof choice === 'number' ? galleries?.find((g) => g.id === choice) ?? null : null;
  const target = choice === 'new' ? newName.trim() : chosen?.name ?? '';
  const canSave = !!target && !busy;
  /** No name typed: "Outfit 1", "Outfit 2"… (the first number that isn't taken). Rename it any time in the gallery. */
  const autoName = () => {
    const taken = new Set([...outfits.values()].map((o) => o.name));
    let n = outfits.size + 1;
    while (taken.has(`Outfit ${n}`)) n++;
    return `Outfit ${n}`;
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      // without an id it's created as a new outfit; the one it was worn from stays as it was
      const saved = await api.saveOutfit({ ...outfit, id: updating ? outfit.id : undefined, name: name.trim() || autoName(), background });
      const id = saved.id!;
      if (choice === 'new') await api.saveGallery({ wardrobe_id: outfit.wardrobe_id, name: target, outfit_ids: [id] });
      else if (chosen && !chosen.outfit_ids.includes(id)) await api.saveGallery({ ...chosen, outfit_ids: [...chosen.outfit_ids, id] });
      onSaved(saved);
      setDone(target);
      window.setTimeout(onClose, 1200);
    } catch (err) {
      alert(`Couldn’t save: ${err}`);
      setBusy(false);
    }
  };
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') save(); };

  /** ✨ Ask the outfit-names model for ideas (from the pieces' names); click one to use it. */
  const suggestNames = async () => {
    setThinking(true);
    setIdeaNote('');
    try {
      const { names } = await api.suggestOutfitNames(outfit.layers.map((l) => l.item_id));
      setIdeas(names);
      if (!names.length) setIdeaNote('no ideas this time — try ✨ again');
      else if (!name.trim()) setName(names[0]);
    } catch (e) {
      setIdeaNote(String(e).includes('503')
        ? 'name ideas need the “Outfit names” AI model: use “🧠 AI models” at the top'
        : 'couldn’t come up with names');
    } finally {
      setThinking(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal save-gallery-modal" onClick={(e) => e.stopPropagation()}>
        {done ? (
          <div className="saved-note">
            <span className="saved-check">✓</span>
            <p>Saved to <b>“{done}”</b> ✿</p>
          </div>
        ) : (
          <>
            <h2>🖼️ Save to gallery</h2>
            <div className="save-gallery-body">
              <div className="save-preview" style={{ background: outfitBgCss(background) }}><OutfitThumb outfit={outfit} width={130} /></div>

              <div className="save-form">
                {outfit.id && (
                  <div className="seg save-mode" role="radiogroup" aria-label="save as">
                    <button className={asNew ? 'on' : ''} role="radio" aria-checked={asNew} onClick={() => setAsNew(true)}
                      title={`keep “${outfit.name}” as it is and save this as another outfit`}>✿ new outfit</button>
                    <button className={!asNew ? 'on' : ''} role="radio" aria-checked={!asNew} onClick={() => setAsNew(false)}
                      title={`save the changes into “${outfit.name}”`}>✎ update “{outfit.name}”</button>
                  </div>
                )}
                <label className="field-label" htmlFor="outfit-name">Outfit name</label>
                <div className="name-row">
                  <input id="outfit-name" value={name} placeholder="optional, e.g. Cosy Sunday" autoFocus={!outfit.name}
                    onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} />
                  <button className={`sparkle-btn${thinking ? ' ai-busy' : ''}`} disabled={thinking} onClick={suggestNames}
                    title={ideas.length ? '✨ more name ideas' : '✨ name ideas for this outfit'}>
                    {thinking ? <Thinking /> : '✨'}
                  </button>
                </div>
                {ideas.length > 0 && (
                  <div className="name-ideas">
                    {ideas.map((idea) => (
                      <button key={idea} className={`name-idea${idea === name ? ' on' : ''}`} onClick={() => setName(idea)}>{idea}</button>
                    ))}
                  </div>
                )}
                {ideaNote && <p className="small suggest-note">{ideaNote}</p>}

                <span className="field-label">Choose a gallery</span>
                <div className="gallery-choices">
                  {galleries === null && <p className="small">loading…</p>}
                  {galleries?.map((g) => {
                    const n = g.outfit_ids.filter((id) => outfits.has(id)).length;
                    return (
                      <button key={g.id} className={`gallery-choice${choice === g.id ? ' on' : ''}`} onClick={() => setChoice(g.id!)}>
                        <GalleryCover gallery={g} outfits={outfits} />
                        <span className="choice-text">
                          <b>{g.name}</b>
                          <small>{`${n} outfit${n === 1 ? '' : 's'}`}</small>
                        </span>
                      </button>
                    );
                  })}
                  <div className={`gallery-choice new${choice === 'new' ? ' on' : ''}`} onClick={() => setChoice('new')}>
                    <span className="gallery-cover add">＋</span>
                    {choice === 'new' ? (
                      <input className="new-gallery-input" value={newName} placeholder="new gallery name" autoFocus={!!outfit.name || galleries?.length !== 0}
                        onChange={(e) => setNewName(e.target.value)} onKeyDown={onEnter} />
                    ) : (
                      <span className="choice-text"><b>New gallery</b><small>start a fresh one</small></span>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="pill ghost" onClick={onClose}>cancel</button>
              <button className="pill sparkle" disabled={!canSave} onClick={save}
                title={!target ? 'choose a gallery' : !name.trim() ? 'no name: it gets a number (rename it in the gallery)' : undefined}>
                {busy ? 'saving…' : `${updating ? 'Update' : 'Save'}${target ? ` to “${target}”` : ''}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
