import { useEffect, useState } from 'react';
import { api, type ModelInfo } from '../api';
import { ConfirmModal } from './ConfirmModal';

const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
const busy = (m: ModelInfo) => m.state === 'queued' || m.state === 'downloading';

/** Ticked by default (and the ones whose absence makes the popup open on its own). The rest are optional. */
export const DEFAULT_MODELS = ['refine']; // SAM 2.1: all cut-outs

/**
 * Lists the AI models with a checkbox each, downloads the ticked ones and shows a bar for each.
 * Downloads run in the backend, so closing this (or reloading) doesn't stop them.
 * `only` limits it to some models, e.g. ["dream"] when ✨ Dream up needs its model first;
 * `onDone` then runs from the button that appears once they're installed.
 */
export function ModelsModal({ initial, onClose, onChange, only, title, doneLabel, onDone }: {
  initial: ModelInfo[];
  onClose: () => void;
  onChange: (models: ModelInfo[]) => void;
  only?: string[];
  title?: string;
  doneLabel?: string;
  onDone?: () => void;
}) {
  const [all, setAll] = useState(initial);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<ModelInfo | null>(null); // 🗑 "delete this model?"
  const [freedNote, setFreedNote] = useState('');
  const models = only ? all.filter((m) => only.includes(m.key)) : all;
  const anyBusy = models.some(busy);
  const missing = models.filter((m) => m.state === 'missing' || m.state === 'error');
  const allDone = models.every((m) => m.state === 'installed');
  // which missing models to download: the defaults (or everything shown, when `only` is used)
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(missing.filter((m) => only || DEFAULT_MODELS.includes(m.key)).map((m) => m.key)));
  const toGet = missing.filter((m) => picked.has(m.key));
  const toggle = (key: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(key)) n.delete(key); else n.add(key);
    return n;
  });

  const update = (ms: ModelInfo[]) => { setAll(ms); onChange(ms); };

  // poll while something is downloading
  useEffect(() => {
    if (!anyBusy) return;
    const t = setInterval(() => api.models().then(update).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [anyBusy]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async (m: ModelInfo) => {
    setError('');
    const { freed, models: ms } = await api.deleteModel(m.key);
    update(ms);
    setFreedNote(`${m.label} deleted${freed ? ` — ${gb(freed)} freed` : ''}.`);
  };

  const download = async () => {
    setError('');
    try { update(await api.downloadModels(toGet.map((m) => m.key))); }
    catch (e) { setError(String(e)); }
  };

  const remaining = toGet.reduce((n, m) => n + m.total, 0);
  const missingPkgs = [...new Set(models.filter((m) => !m.packages_ok).flatMap((m) => m.packages))]; // shown ones only

  return (
    <div className="modal-backdrop" onClick={anyBusy ? undefined : onClose}>
      <div className="modal models" onClick={(e) => e.stopPropagation()}>
        <h2>{allDone ? (onDone ? 'Ready ✨' : 'All set ♡') : title ?? '✨ Download the AI models'}</h2>
        {!allDone && (
          <p className="small">
            {only
              ? 'This feature runs on your own computer, so its model has to be downloaded once.'
              : 'Cozy Closet runs its AI on your own computer. Tick what you want; it’s a one-time download, '
                + 'and everything else works without them. You can come back for the rest any time.'}
          </p>
        )}

        <p className="small warmup-note">
          ⏳ The first time you use a model after opening Cozy Closet, it takes a little longer
          (about 10–20 seconds) while it loads. After that it’s quick until you close the app.
        </p>

        <ul className="model-list">
          {models.map((m) => {
            const pct = m.state === 'installed' ? 100 : m.total ? Math.min(100, (m.done / m.total) * 100) : 0;
            return (
              <li key={m.key} className={`model-row ${m.state}`}>
                <div className="model-head">
                  {m.state === 'missing' || m.state === 'error' ? (
                    <label className="model-pick">
                      <input type="checkbox" checked={picked.has(m.key)} disabled={anyBusy} onChange={() => toggle(m.key)} />
                      <b>{m.label}</b>
                      {!only && !DEFAULT_MODELS.includes(m.key) && <span className="small optional">optional</span>}
                    </label>
                  ) : <b>{m.label}</b>}
                  <span className="small model-state">
                    {m.state === 'installed' && <>
                      ✓ installed
                      <button className="icon-btn small-icon" title={`delete ${m.label} from this computer`}
                        disabled={anyBusy} onClick={() => setRemoving(m)}>🗑</button>
                    </>}
                    {m.state === 'missing' && gb(m.total)}
                    {m.state === 'queued' && 'waiting…'}
                    {m.state === 'downloading' && `${gb(m.done)} / ${gb(m.total)}`}
                    {m.state === 'error' && 'failed'}
                  </span>
                </div>
                <div className="small">{m.feature}</div>
                <div className="bar"><div style={{ width: `${pct}%` }} /></div>
                {m.error && <div className="small model-error">{m.error}</div>}
              </li>
            );
          })}
        </ul>

        {missingPkgs.length > 0 && (
          <p className="small model-error">
            Some features also need Python packages that aren’t installed: <code>{missingPkgs.join(', ')}</code>.
            See the README for <code>pip install -r requirements.txt</code>.
          </p>
        )}
        {error && <p className="small model-error">{error}</p>}
        {freedNote && <p className="small">{freedNote}</p>}

        <div className="modal-actions">
          {allDone ? (
            <button className="pill" onClick={onDone ?? onClose}>{doneLabel ?? 'let’s go ♡'}</button>
          ) : (
            <>
              <button className="pill ghost" onClick={onClose}>{anyBusy ? 'hide (keeps downloading)' : only ? 'not now' : 'close'}</button>
              <button className="pill sparkle" disabled={anyBusy || toGet.length === 0} onClick={download}>
                {anyBusy ? 'downloading…' : toGet.length ? `⬇️ download (${gb(remaining)})` : 'tick something to download'}
              </button>
            </>
          )}
        </div>

        {removing && (
          <ConfirmModal title={`Delete ${removing.label}?`} confirmLabel="delete model"
            onConfirm={() => remove(removing).catch((e) => {
              throw new Error(String(e).includes('409') ? 'It’s still in use — restart the backend and try again.' : String(e));
            })}
            onClose={() => setRemoving(null)}>
            <p>Frees about <b>{gb(removing.total)}</b>. {removing.feature.replace(/^✨ /, '')} stops working until you download it again here.</p>
            <p className="small">
              It’s removed from your computer’s Hugging Face cache, so another program that uses the very same model
              would have to download it again too.
            </p>
          </ConfirmModal>
        )}
      </div>
    </div>
  );
}
