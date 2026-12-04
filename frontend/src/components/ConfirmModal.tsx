import { useState, type ReactNode } from 'react';
import { useEscape } from './OutfitThumb';

/** A friendly "are you sure?" (instead of the browser's confirm box). */
export function ConfirmModal({ title, children, confirmLabel = 'delete', danger = true, onConfirm, onClose }: {
  title: string; children?: ReactNode; confirmLabel?: string; danger?: boolean;
  onConfirm: () => Promise<unknown> | void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const go = async () => {
    setBusy(true);
    try { await onConfirm(); onClose(); }
    catch (err) { alert(String(err)); setBusy(false); }
  };
  return (
    <div className="modal-backdrop confirm-backdrop" onClick={onClose}>
      <div className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div className="modal-actions">
          <button className="pill ghost" onClick={onClose} autoFocus>cancel</button>
          <button className={`pill${danger ? ' danger-solid' : ' sparkle'}`} disabled={busy} onClick={go}>
            {busy ? '…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
