import { useEffect, useState } from 'react';
import { useCloset } from './store';
import { Closet } from './components/Closet';
import { PlanningTable } from './components/PlanningTable';
import { Mannequin } from './components/Mannequin';
import { AddItemModal, NO_PICTURE_NOTE, imageFrom, imageFromDrop, imageFromPaste,isOutsidePictureDrag } from './components/AddItemModal';
import { DreamModal } from './components/DreamModal';
import { ItemDetail } from './components/ItemDetail';
import { DEFAULT_MODELS, ModelsModal } from './components/ModelsModal';
import { PeopleModal } from './components/PeopleModal';
import { GalleryModal } from './components/GalleryModal';
import { WardrobesModal } from './components/WardrobesModal';
import { api, type ModelInfo } from './api';

/** The "room": wall + floor, with wardrobe (left), planning table (middle), mannequin (right). */
export default function App() {
  const { load, wardrobes, wardrobeId, setWardrobe, selected, peopleOpen, setPeopleOpen, galleryOpen, setGalleryOpen, mannequinSide } = useCloset();
  const [modal, setModal] = useState<null | 'add' | 'dream'>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null); // short-lived hint, e.g. "no picture on the clipboard"
  const showNote = (msg: string) => { setNote(msg); window.setTimeout(() => setNote(null), 5000); };
  const [pasted, setPasted] = useState<File | null>(null);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [showModels, setShowModels] = useState(false);
  const [showWardrobes, setShowWardrobes] = useState(false); // 👗 add / rename / delete wardrobes
  const [dreamGate, setDreamGate] = useState(false); // "✨ Dream up needs its model first"
  const modelsMissing = !!models?.some((m) => m.state !== 'installed');

  useEffect(() => {
    load().catch(() => setError('Can’t reach the backend — is uvicorn running on :8000?'));
  }, [load]);

  // First run: pop up the model downloader if a default model (cut-outs, refining) is missing.
  // Optional ones (autofill, dream) never nag. "close" = don't ask again this session.
  useEffect(() => {
    api.models().then((ms) => {
      setModels(ms);
      const needed = ms.some((m) => DEFAULT_MODELS.includes(m.key) && m.state !== 'installed');
      if (needed && !sessionStorage.getItem('models-later')) setShowModels(true);
    }).catch(() => {});
  }, []);

  /** ✨ Dream up: open it straight away if its model is there, otherwise offer to download it first. */
  const openDream = async () => {
    const ms = await api.models().catch(() => models);
    if (ms) setModels(ms);
    const dream = ms?.find((m) => m.key === 'dream');
    if (dream && dream.state !== 'installed') setDreamGate(true);
    else setModal('dream');
  };

    // Ctrl+V anywhere in the room -> open "Add item" with the pasted picture
  useEffect(() => {
    if (modal) return; // an open dialog handles its own pastes
    const onPaste = async (e: ClipboardEvent) => {
      // an image on the clipboard opens "Add item" even if a text box has focus (it can't take an
      // image anyway); text pastes normally. Other dialogs (item card, people…) are left alone.
      if (document.querySelector('.modal-backdrop')) return;
      const textBox = !!(e.target as HTMLElement).closest?.('input,textarea');
      if (imageFrom(e.clipboardData)) e.preventDefault();
      const f = await imageFromPaste(e.clipboardData, textBox);
      if (!f && textBox) return; // plain text into a text box
      if (!f) {
        showNote(NO_PICTURE_NOTE);
        return;
      }
      setPasted(f);
      setModal('add');
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [modal]);

  // a picture dragged in from Chrome / Explorer anywhere in the room -> "Add item" with it
  // (Chrome's "Copy image" sometimes puts nothing on the clipboard; dragging always works)
  useEffect(() => {
    if (modal) return;
    const onOver = (e: DragEvent) => {
      if (document.querySelector('.modal-backdrop') || !isOutsidePictureDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = async (e: DragEvent) => {
      if (e.defaultPrevented || document.querySelector('.modal-backdrop') || !isOutsidePictureDrag(e.dataTransfer)) return;
      e.preventDefault();
      const f = await imageFromDrop(e.dataTransfer);
      if (!f) { showNote('Couldn’t get that picture 🤔 try saving it and adding the file'); return; }
      setPasted(f);
      setModal('add');
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => { window.removeEventListener('dragover', onOver); window.removeEventListener('drop', onDrop); };
  }, [modal]);

  return (
    <div className="room">
      <header className="wall">
        <div className="window" aria-hidden />
        <h1>🎀 Cozy Closet</h1>
        <div className="wardrobe-picker">
          <select value={wardrobeId ?? ''} onChange={(e) => setWardrobe(Number(e.target.value))}>
            {wardrobes.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <button className="pill" title="add, rename or delete wardrobes" onClick={() => setShowWardrobes(true)}>
            ＋ wardrobe
          </button>
          {/* always there: highlighted while something's missing, plain once everything is installed */}
          <button className={`pill${modelsMissing ? ' sparkle' : ''}`} onClick={() => setShowModels(true)}
            title={modelsMissing ? 'download AI models' : 'all AI models are installed'}>
            {modelsMissing ? '⬇️ AI models' : '🧠 AI models'}
          </button>
          <button className="pill" title="faces for the mannequin" onClick={() => setPeopleOpen(true)}>👥 People</button>
          <button className="pill" title="your saved outfits, in galleries" onClick={() => setGalleryOpen(true)}>🖼️ Gallery</button>
        </div>
        <div className="frame" aria-hidden>🌷</div>
      </header>

      {error && <div className="toast">{error}</div>}
      {note && !error && <div className="toast">{note}</div>}

      {/* keyed, so moving the mannequin to the other side keeps what's on it and on the table */}
      <main className={`floor${mannequinSide === 'left' ? ' mannequin-left' : ''}`}>
        {(mannequinSide === 'left' ? ['closet', 'mannequin', 'table'] : ['closet', 'table', 'mannequin']).map((part) =>
          part === 'closet' ? <Closet key="closet" onAdd={() => { setPasted(null); setModal('add'); }} onDream={openDream} />
            : part === 'table' ? <PlanningTable key="table" />
            : <Mannequin key="mannequin" />)}
      </main>

      <footer className="credit">created by: Olivia Buhr ♡</footer>

      {modal === 'add' && <AddItemModal initialFile={pasted} onClose={() => { setModal(null); setPasted(null); }} />}
      {modal === 'dream' && <DreamModal onClose={() => setModal(null)} />}
      {selected && <ItemDetail item={selected} />}
      {peopleOpen && <PeopleModal onClose={() => setPeopleOpen(false)} />}
      {showWardrobes && <WardrobesModal onClose={() => setShowWardrobes(false)} />}
      {galleryOpen && <GalleryModal onClose={() => setGalleryOpen(false)} />}
      {dreamGate && models && (
        <ModelsModal only={['dream']} title="✨ Dream up needs its model first" doneLabel="start dreaming ✨"
          initial={models} onChange={setModels} onClose={() => setDreamGate(false)}
          onDone={() => { setDreamGate(false); setModal('dream'); }} />
      )}
      {showModels && models && (
        <ModelsModal initial={models} onChange={setModels}
          onClose={() => { sessionStorage.setItem('models-later', '1'); setShowModels(false); }} />
      )}
    </div>
  );
}
