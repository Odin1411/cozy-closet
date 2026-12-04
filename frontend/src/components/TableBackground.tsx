import { useEffect, useRef, useState } from 'react';

/** Ready-made backgrounds for the planning table (CSS `background` values). */
export const TABLE_BACKGROUNDS: { key: string; label: string; css: string }[] = [
  { key: 'linen', label: 'Linen', css: 'radial-gradient(circle at 20% 20%, rgba(255,255,255,.6), transparent 40%), repeating-linear-gradient(45deg, #fdf6ee 0 6px, #fbefe2 6px 12px)' },
  { key: 'cream', label: 'Cream', css: '#fdf6ee' },
  { key: 'blush', label: 'Blush', css: 'linear-gradient(160deg, #ffe4ec, #fff4f7)' },
  { key: 'mint', label: 'Mint', css: 'linear-gradient(160deg, #dff3ea, #f3fbf7)' },
  { key: 'sky', label: 'Sky', css: 'linear-gradient(180deg, #dcecfb, #f6fbff)' },
  { key: 'grid', label: 'Grid paper', css: 'linear-gradient(#e8dcd2 1px, transparent 1px) 0 0 / 24px 24px, linear-gradient(90deg, #e8dcd2 1px, transparent 1px) 0 0 / 24px 24px, #fffdf9' },
  { key: 'dots', label: 'Polka dots', css: 'radial-gradient(circle, #f7c6d4 3px, transparent 3.5px) 0 0 / 26px 26px, #fff7f9' },
  { key: 'wood', label: 'Wood', css: 'repeating-linear-gradient(90deg, rgba(0,0,0,.05) 0 2px, transparent 2px 70px), linear-gradient(180deg, #d9a978, #c99566)' },
  { key: 'night', label: 'Night', css: 'radial-gradient(circle at 30% 20%, #4b3f6b, #262038)' },
];

export type TableBg = { kind: 'preset'; key: string } | { kind: 'image'; url: string };
const KEY = 'cozy-table-bg';
const MAX_SIDE = 1600; // your own picture is shrunk to this, so it fits in the browser's storage

export const loadTableBg = (): TableBg => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '') as TableBg; } catch { return { kind: 'preset', key: 'linen' }; }
};
export const tableBgCss = (bg: TableBg): string =>
  bg.kind === 'image' ? `center / cover no-repeat url("${bg.url}")`
    : TABLE_BACKGROUNDS.find((b) => b.key === bg.key)?.css ?? TABLE_BACKGROUNDS[0].css;

/** Shrink a picture and turn it into a data URL (JPEG) small enough to remember locally. */
async function shrink(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

/** 🎨 button + little panel to pick the planning table's background. Remembered on this computer. */
export function TableBackgroundPicker({ value, onChange }: { value: TableBg; onChange: (bg: TableBg) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  // close when clicking anywhere else
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const pick = (bg: TableBg) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(bg));
      onChange(bg);
      setError('');
    } catch {
      setError('That picture is too big to remember — try a smaller one.');
    }
  };

  const ownPicture = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    try { pick({ kind: 'image', url: await shrink(file) }); }
    catch { setError('Couldn’t read that picture.'); }
  };

  return (
    <div className="bg-picker" ref={box}>
      <button className={`pill${open ? ' on' : ''}`} title="change the table’s background" onClick={() => setOpen((o) => !o)}>🎨</button>
      {open && (
        <div className="bg-panel">
          <b>Table background</b>
          <div className="bg-swatches">
            {TABLE_BACKGROUNDS.map((b) => (
              <button key={b.key} title={b.label} aria-label={b.label} style={{ background: b.css }}
                className={`bg-swatch${value.kind === 'preset' && value.key === b.key ? ' on' : ''}`}
                onClick={() => pick({ kind: 'preset', key: b.key })} />
            ))}
            {value.kind === 'image' && (
              <button className="bg-swatch on" title="your picture" style={{ background: tableBgCss(value) }} />
            )}
          </div>
          <label className="pill ghost bg-own">
            🖼️ your own picture
            <input type="file" accept="image/*" hidden onChange={(e) => ownPicture(e.target.files?.[0])} />
          </label>
          {error && <p className="small model-error">{error}</p>}
        </div>
      )}
    </div>
  );
}
