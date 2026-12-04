import { useState } from 'react';
import { api, mediaUrl } from '../api';
import type { Item } from '../types';
import { Thinking } from './Thinking';

type Pt = { x: number; y: number; label: 0 | 1 };

/**
 * 🎯 SAM 2 point refining: click the garment on the original photo to keep it, shift-click
 * (or right-click) to remove bits. Every click re-cuts the item from all points so far,
 * and the result shows on the right straight away. The cut-out is saved as you go.
 */
export function PointRefiner({ item, onUpdated }: { item: Item; onUpdated: (it: Item) => void }) {
  const [points, setPoints] = useState<Pt[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nat, setNat] = useState({ w: 1, h: 1 }); // natural size of the original, for the dots

  const recut = async (next: Pt[]) => {
    setPoints(next);
    if (!next.some((p) => p.label === 1)) return; // SAM needs at least one "keep" point
    setBusy(true);
    setError('');
    try {
      onUpdated(await api.recut(item.id, { points: next }));
    } catch (e) {
      setError(String(e).includes('503')
        ? 'Point refining needs the SAM 2 model: get it from “⬇️ AI models” at the top.'
        : `Couldn’t refine: ${e}`);
      setPoints(points); // that click didn't happen
    } finally {
      setBusy(false);
    }
  };

  const click = (e: React.MouseEvent<HTMLImageElement>, remove: boolean) => {
    if (busy) return;
    const img = e.currentTarget;
    const r = img.getBoundingClientRect();
    recut([...points, {
      x: ((e.clientX - r.left) / r.width) * img.naturalWidth,
      y: ((e.clientY - r.top) / r.height) * img.naturalHeight,
      label: remove || e.shiftKey || e.altKey ? 0 : 1,
    }]);
  };

  return (
    <div className="point-refiner">
      <p className="small">
        🎯 Click the garment to <b>keep</b> it · <b>shift-click</b> or <b>right-click</b> to <b>remove</b> bits.
      </p>
      <div className="compare">
        <div className="refine">
          <img src={mediaUrl(item.original_path)} alt="original photo"
            onClick={(e) => click(e, false)}
            onContextMenu={(e) => { e.preventDefault(); click(e, true); }}
            onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
          {points.map((p, i) => (
            <span key={i} className={`dot ${p.label ? 'keep' : 'drop'}`}
              style={{ left: `${(p.x / nat.w) * 100}%`, top: `${(p.y / nat.h) * 100}%` }} />
          ))}
        </div>
        <div className="checker">
          <img src={mediaUrl(item.cutout_path)} alt="cut-out" style={{ opacity: busy ? 0.4 : 1 }} />
        </div>
      </div>
      {error && <p className="small model-error">{error}</p>}
      <div className="refiner-actions">
        <span className="small">{busy ? <Thinking icon="✂️" label="cutting" /> : points.length ? `${points.length} point${points.length > 1 ? 's' : ''}` : 'no points yet'}</span>
        <button className="pill ghost" disabled={busy || points.length === 0} onClick={() => recut(points.slice(0, -1))}>↶ undo last point</button>
        <button className="pill ghost" disabled={busy || points.length === 0} onClick={() => setPoints([])}>clear points</button>
      </div>
    </div>
  );
}
