import { useEffect, useRef, useState } from 'react';
import { api, BODY_LIMITS, HEAD_SCALE, mediaUrl, type Person, type PersonPatch } from '../api';
import { bodyOf, DEFAULT_BODY, DressForm, FEET_ORIGIN } from './DressForm';
import { imageFrom } from './AddItemModal';

const VIEW = 260;    // px: the square crop area; the circle fills it
const OUT = 512;     // px: size of the saved face
const MAX_ZOOM = 4;

type Step = 'choose' | 'camera' | 'crop';

/** A person who doesn't exist yet: they're created when their face is saved (cancel = nothing made). */
export const newPersonDraft = (name: string): Person => ({ id: 0, name, face_path: null, head_scale: 1, ...DEFAULT_BODY });

// skin tones offered as one-click swatches (any colour is possible with the picker next to them)
const SKINS = ['#f6e3d6', '#f3d2bd', '#e8bb96', '#d29e74', '#b07a52', '#8a5a3b', '#63402b', '#4a2f22'];

/**
 * One person: name, face, head size and their mannequin's body (skin, shoulders, hips, height),
 * with a live preview on the right. `person.id === 0` = new person.
 *   choose -> 📷 take a picture (webcam) or 🖼️ import (file / drop / Ctrl+V)
 *   crop   -> drag to position, slider or scroll to zoom, inside a circle
 *   save   -> a round PNG goes to the backend (~/.cozy-closet/profile)
 */
export function FaceModal({ person, onClose, onSaved, onTweak, onDeleted }: {
  person: Person; onClose: () => void; onSaved: (p: Person) => void;
  onTweak: (patch: PersonPatch) => void; // live: head size / body; the mannequin behind updates as you slide
  onDeleted: (id: number) => void;
}) {
  const onHeadScale = (v: number) => onTweak({ head_scale: Math.round(Math.min(HEAD_SCALE.max, Math.max(HEAD_SCALE.min, v)) * 1000) / 1000 });
  const [step, setStep] = useState<Step>('choose');
  const [name, setName] = useState(person.name);
  const [src, setSrc] = useState<string | null>(null); // image being cropped
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const takeFile = (f: File | null | undefined) => {
    if (!f || !f.type.startsWith('image/')) return;
    const r = new FileReader();
    r.onload = () => { setSrc(String(r.result)); setStep('crop'); setError(''); };
    r.readAsDataURL(f);
  };

  // Ctrl+V a picture any time before cropping
  useEffect(() => {
    if (step === 'crop') return;
    const onPaste = (e: ClipboardEvent) => {
      const f = imageFrom(e.clipboardData);
      if (f) { e.preventDefault(); takeFile(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [step]);

  const remove = async () => {
    setBusy(true);
    try { onSaved(await api.deleteFace(person.id)); setBusy(false); }
    catch (e) { setError(`Couldn’t remove it: ${e}`); setBusy(false); }
  };

  const isNew = person.id === 0;

  /** Create the new person now, with the name, head size and body chosen so far. Returns them. */
  const createNow = async (): Promise<Person> => {
    const id = (await api.createPerson(name.trim() || person.name)).id;
    const { head_scale, skin_color, shoulder_width, waist_width, hip_width, height } = person;
    return api.updatePerson(id, { head_scale, skin_color, shoulder_width, waist_width, hip_width, height });
  };

  /** 💾 Save a new person without a face (one can be added any time later). */
  const saveWithoutFace = async () => {
    setBusy(true);
    setError('');
    try { onSaved(await createNow()); onClose(); }
    catch (e) { setError(`Couldn’t save: ${e}`); setBusy(false); }
  };

  /** Rename when you leave the field or press Enter (an empty name keeps the old one). */
  const saveName = async () => {
    const n = name.trim();
    if (!n || n === person.name) { setName(person.name); return; }
    if (isNew) return; // used when they're created
    try { onSaved(await api.updatePerson(person.id, { name: n })); }
    catch (e) { setError(`Couldn’t rename: ${e}`); }
  };

  const deletePerson = async () => {
    if (!confirm(`Delete ${person.name}? Their face is removed too.`)) return;
    setBusy(true);
    try { await api.deletePerson(person.id); onDeleted(person.id); onClose(); }
    catch (e) { setError(`Couldn’t delete: ${e}`); setBusy(false); }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal face-modal${step === 'choose' ? ' with-body' : ''}`} onClick={(e) => e.stopPropagation()}>
        <h2>{step === 'crop' ? 'Fit it in the circle' : isNew ? 'Add a person' : `${person.name} on the mannequin`}</h2>

        {step === 'choose' && (
          <>
          <div className="person-editor">
          <div className="person-main">
            <label className="person-name">
              <span>name</span>
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveName}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            </label>
            <p className="small">A face is optional and stays on your computer: take a picture or import one, then fit it into the circle. Or just press save.</p>
            <div className="face-choose"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); takeFile(imageFrom(e.dataTransfer)); }}>
              {person.face_path && <img className="face-current" src={mediaUrl(person.face_path)} alt={`${person.name}’s face`} />}
              <button className="pill" onClick={() => { setError(''); setStep('camera'); }}>📷 take a picture</button>
              <label className="pill">
                🖼️ import a photo
                <input type="file" accept="image/*" hidden onChange={(e) => takeFile(e.target.files?.[0])} />
              </label>
              <span className="small">…or drop / <b>Ctrl+V</b> one here</span>
            </div>
            {<label className="head-size">
              <span>head size</span>
              <input className="zoom" type="range" min={HEAD_SCALE.min} max={HEAD_SCALE.max} step={0.01}
                value={person.head_scale} onChange={(e) => onHeadScale(Number(e.target.value))} />
              <button className="pill ghost" disabled={person.head_scale === 1} onClick={() => onHeadScale(1)}>reset</button>
            </label>}
            <p className="small">Tip: you can also scroll over the mannequin’s head to resize it.</p>
            {error && <p className="small model-error">{error}</p>}
          </div>
            <BodyEditor person={person} onTweak={onTweak} />
          </div>
            <div className="modal-actions">
              {!isNew && <button className="pill danger" disabled={busy} onClick={deletePerson}>delete {person.name}</button>}
              {person.face_path && <button className="pill ghost" disabled={busy} onClick={remove}>remove face</button>}
              <button className={isNew ? 'pill ghost' : 'pill'} onClick={onClose}>{isNew ? 'cancel' : 'done ♡'}</button>
              {isNew && <button className="pill" disabled={busy} onClick={saveWithoutFace}
                title="save them now; you can add a face any time later">{busy ? 'saving…' : 'save ♡'}</button>}
            </div>
          </>
        )}

        {step === 'camera' && (
          <Camera
            onShot={(url) => { setSrc(url); setStep('crop'); }}
            onError={(msg) => { setError(msg); setStep('choose'); }}
            onBack={() => setStep('choose')}
          />
        )}

        {step === 'crop' && src && (
          <Cropper src={src} busy={busy} error={error}
            onBack={() => { setSrc(null); setStep('choose'); }}
            onDone={async (png) => {
              setBusy(true);
              setError('');
              try {
                const id = person.id || (await createNow()).id; // new: create them now
                onSaved(await api.setFace(id, png));
                setStep('choose'); setSrc(null); setBusy(false);
              }
              catch (e) { setError(`Couldn’t save it: ${e}`); setBusy(false); }
            }} />
        )}
      </div>
    </div>
  );
}

/** Webcam preview (mirrored, like a mirror) + "snap". The camera is switched off when this closes. */
function Camera({ onShot, onError, onBack }: {
  onShot: (dataUrl: string) => void; onError: (msg: string) => void; onBack: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 } }, audio: false })
      .then((s) => {
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch((e: DOMException) => onError(
        e?.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser, or import a photo instead.'
          : e?.name === 'NotFoundError' ? 'No camera found. Import a photo instead.'
          : `Couldn’t start the camera (${e?.message ?? e}). Import a photo instead.`));
    if (!navigator.mediaDevices) onError('This browser can’t use the camera here. Import a photo instead.');
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d')!;
    ctx.translate(c.width, 0); // keep it mirrored, so the photo looks like the preview did
    ctx.scale(-1, 1);
    ctx.drawImage(v, 0, 0);
    onShot(c.toDataURL('image/jpeg', 0.92));
  };

  return (
    <>
      <div className="camera">
        <video ref={video} autoPlay playsInline muted onLoadedData={() => setReady(true)} />
        <div className="camera-guide" aria-hidden />
      </div>
      <div className="modal-actions">
        <button className="pill ghost" onClick={onBack}>back</button>
        <button className="pill" disabled={!ready} onClick={snap}>{ready ? '📸 snap' : 'starting camera…'}</button>
      </div>
    </>
  );
}

/** Drag to move, slider / scroll to zoom; the picture always covers the whole circle. */
function Cropper({ src, busy, error, onBack, onDone }: {
  src: string; busy: boolean; error: string; onBack: () => void; onDone: (png: Blob) => void;
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 }); // top-left of the picture inside the crop area, px
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const im = new Image();
    im.onload = () => {
      setImg(im);
      setZoom(1);
      const s = VIEW / Math.min(im.width, im.height); // zoom 1 = the short side just fills the circle
      setOff({ x: (VIEW - im.width * s) / 2, y: (VIEW - im.height * s) / 2 });
    };
    im.src = src;
  }, [src]);

  const base = img ? VIEW / Math.min(img.width, img.height) : 1;
  const w = img ? img.width * base * zoom : VIEW;
  const h = img ? img.height * base * zoom : VIEW;
  // never let an edge of the picture come inside the circle's square
  const clamp = (o: { x: number; y: number }, ww = w, hh = h) => ({
    x: Math.min(0, Math.max(VIEW - ww, o.x)),
    y: Math.min(0, Math.max(VIEW - hh, o.y)),
  });

  /** Zoom around the middle of the circle, so what you're looking at stays put. */
  const setZoomCentered = (z: number) => {
    if (!img) return;
    const nz = Math.min(MAX_ZOOM, Math.max(1, z));
    const k = nz / zoom;
    const nw = img.width * base * nz, nh = img.height * base * nz;
    setOff((o) => clamp({ x: VIEW / 2 - (VIEW / 2 - o.x) * k, y: VIEW / 2 - (VIEW / 2 - o.y) * k }, nw, nh));
    setZoom(nz);
  };

  const save = () => {
    if (!img) return;
    const c = document.createElement('canvas');
    c.width = c.height = OUT;
    const ctx = c.getContext('2d')!;
    const r = OUT / VIEW;
    ctx.beginPath();
    ctx.arc(OUT / 2, OUT / 2, OUT / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, off.x * r, off.y * r, w * r, h * r);
    c.toBlob((b) => b && onDone(b), 'image/png');
  };

  return (
    <>
      <p className="small">Drag to move · scroll or use the slider to zoom.</p>
      <div className="cropper" style={{ width: VIEW, height: VIEW }}
        onPointerDown={(e) => {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setOff(clamp({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
        }}
        onPointerUp={() => { drag.current = null; }}
        onWheel={(e) => setZoomCentered(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}>
        {img && <img src={src} alt="" draggable={false} style={{ left: off.x, top: off.y, width: w, height: h }} />}
        <div className="cropper-mask" aria-hidden />
      </div>
      <input className="zoom" type="range" min={1} max={MAX_ZOOM} step={0.01} value={zoom}
        onChange={(e) => setZoomCentered(Number(e.target.value))} aria-label="zoom" />
      {error && <p className="small model-error">{error}</p>}
      <div className="modal-actions">
        <button className="pill ghost" onClick={onBack}>choose another</button>
        <button className="pill" disabled={!img || busy} onClick={save}>{busy ? 'saving…' : 'use this ♡'}</button>
      </div>
    </>
  );
}

/** Live preview of this person's mannequin + skin colour and body sliders. */
function BodyEditor({ person, onTweak }: { person: Person; onTweak: (patch: PersonPatch) => void }) {
  const body = bodyOf(person);
  const isDefault = body.skin_color === DEFAULT_BODY.skin_color && body.shoulder_width === 1 && body.waist_width === 1
    && body.hip_width === 1 && body.height === 1;
  const slider = (label: string, key: keyof typeof BODY_LIMITS) => (
    <label className="body-slider">
      <span>{label}</span>
      <input type="range" min={BODY_LIMITS[key][0]} max={BODY_LIMITS[key][1]} step={0.01} value={body[key]}
        onChange={(e) => onTweak({ [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <div className="body-editor">
      <div className="body-preview" aria-label={`${person.name}’s mannequin`}>
        <div className="figure" style={{ transform: `scale(${body.height})`, transformOrigin: FEET_ORIGIN }}>
          <DressForm body={body} faceUrl={person.face_path ? mediaUrl(person.face_path) : null}
            headScale={person.head_scale} personName={null} clipId="head-clip-preview" />
        </div>
      </div>
      <div className="skin-row" role="radiogroup" aria-label="skin colour">
        {SKINS.map((c) => (
          <button key={c} className={`skin${c === body.skin_color ? ' on' : ''}`} style={{ background: c }}
            title={c} aria-label={`skin ${c}`} onClick={() => onTweak({ skin_color: c })} />
        ))}
        <label className={`skin custom${SKINS.includes(body.skin_color) ? '' : ' on'}`} title="any colour"
          style={{ background: SKINS.includes(body.skin_color) ? undefined : body.skin_color }}>
          <input type="color" value={body.skin_color} onChange={(e) => onTweak({ skin_color: e.target.value })} />
        </label>
      </div>
      {slider('shoulders', 'shoulder_width')}
      {slider('waist', 'waist_width')}
      {slider('hips', 'hip_width')}
      {slider('height', 'height')}
      <button className="pill ghost" disabled={isDefault}
        onClick={() => onTweak({ skin_color: DEFAULT_BODY.skin_color, shoulder_width: 1, waist_width: 1, hip_width: 1, height: 1 })}>
        reset body
      </button>
    </div>
  );
}
