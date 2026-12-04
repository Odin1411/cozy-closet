import { useState } from 'react';
import { useEscape } from './OutfitThumb';

/**
 * 💾 Save the planning table as a named plan. A plan that's already saved can be updated, or
 * kept as it was with this version saved next to it ("save as new").
 */
export function SavePlanModal({ name: initialName, saved, preview, onSave, onClose }: {
  name: string; saved: boolean; preview: string | null;
  onSave: (name: string, asNew: boolean) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEscape(onClose);

  const go = async (asNew: boolean) => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await onSave(name.trim(), asNew);
      setDone(true);
      window.setTimeout(onClose, 900);
    } catch (err) {
      alert(`Couldn’t save the plan: ${err}`);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal save-plan-modal" onClick={(e) => e.stopPropagation()}>
        {done ? (
          <div className="saved-note">
            <span className="saved-check">✓</span>
            <p>Saved <b>“{name.trim()}”</b> ✿</p>
          </div>
        ) : (
          <>
            <h2>💾 {saved ? 'Save plan' : 'Save as a plan'}</h2>
            <div className="plan-preview">
              {preview ? <img src={preview} alt="your table" /> : <span className="small">taking a peek…</span>}
            </div>
            <label className="field-label" htmlFor="plan-name">Plan name</label>
            <input id="plan-name" className="text-field" autoFocus value={name} placeholder="Weekend ideas"
              onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go(false)} />
            <div className="modal-actions">
              <button className="pill ghost" onClick={onClose}>cancel</button>
              {saved && (
                <button className="pill" disabled={!name.trim() || busy} onClick={() => go(true)}
                  title="keep the saved plan as it was and save this as another one">save as new</button>
              )}
              <button className="pill sparkle" disabled={!name.trim() || busy} onClick={() => go(false)}>
                {busy ? 'saving…' : saved ? '💾 Save changes' : '💾 Save'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
