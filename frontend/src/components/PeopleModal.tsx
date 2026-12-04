import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl, type Person } from '../api';
import { useCloset } from '../store';
import { FaceModal, newPersonDraft } from './FaceModal';

export const MAX_PEOPLE = 12; // keep in sync with backend/app/main.py

/**
 * 👥 People: 12 round slots in two rows that scroll sideways.
 *   face  -> show this person on the mannequin (click again: no face)
 *   ✎     -> change their face / head size / delete them
 *   name  -> click to rename in place
 *   ＋    -> add someone (take a picture or import one)
 */
export function PeopleModal({ onClose }: { onClose: () => void }) {
  const { people, personId, setPersonId, upsertPerson, removePerson, tweakPerson } = useCloset();
  const [editing, setEditing] = useState<Person | null>(null); // face dialog (id 0 = new person)
  const row = useRef<HTMLDivElement>(null);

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
  }, []);

  const shown = people.slice(0, MAX_PEOPLE);
  const empty = Math.max(0, MAX_PEOPLE - shown.length);
  const editingPerson = editing && (editing.id ? people.find((p) => p.id === editing.id) ?? null : editing);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal people-modal" onClick={(e) => e.stopPropagation()}>
        <h2>👥 People</h2>
        <p className="small">
          Click a face to put it on the mannequin · click a name to rename · <b>✎</b> to change a face · <b>＋</b> to add someone
        </p>

        <div className="people-grid" ref={row}>
          {shown.map((p) => (
            <div key={p.id} className={`person-slot${p.id === personId ? ' on' : ''}`}>
              <div className="face-wrap">
                <button className="face-circle" onClick={() => setPersonId(p.id === personId ? null : p.id)}
                  title={p.id === personId ? `${p.name} is on the mannequin (click: no face)` : `put ${p.name} on the mannequin`}>
                  {p.face_path ? <img src={mediaUrl(p.face_path)} alt="" /> : <span className="initial">{p.name.slice(0, 1).toUpperCase()}</span>}
                </button>
                <button className="face-edit" title={`change ${p.name}’s face`} onClick={() => setEditing(p)}>✎</button>
              </div>
              <NameEdit person={p} onSaved={upsertPerson} />
            </div>
          ))}
          {Array.from({ length: empty }, (_, i) => (
            <div key={`vacant-${i}`} className="person-slot vacant">
              <button className="face-circle add" title="add a person" onClick={() => setEditing(newPersonDraft(`Person ${shown.length + 1}`))}>＋</button>
              <span className="person-label">add</span>
            </div>
          ))}
        </div>

        <div className="modal-actions">
          <span className="small people-count">{shown.length} / {MAX_PEOPLE}</span>
          <button className="pill" onClick={onClose}>done ♡</button>
        </div>
      </div>

      {editingPerson && (
        <div onClick={(e) => e.stopPropagation()}>
          <FaceModal key={editingPerson.id} person={editingPerson}
            onSaved={(p) => {
              upsertPerson(p);
              if (!editingPerson.id) { setPersonId(p.id); setEditing(p); } // new person: show them right away
            }}
            onTweak={(patch) => (editingPerson.id
              ? tweakPerson(editingPerson.id, patch)                // saved person: live + saved
              : setEditing((d) => (d ? { ...d, ...patch } : d)))}  // new person: kept until they're created
            onDeleted={removePerson}
            onClose={() => setEditing(null)} />
        </div>
      )}
    </div>
  );
}

/** The name under a face: click to edit, Enter / click away saves, Escape cancels. */
function NameEdit({ person, onSaved }: { person: Person; onSaved: (p: Person) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(person.name);
  useEffect(() => setName(person.name), [person.name]);

  const save = async () => {
    setEditing(false);
    const n = name.trim();
    if (!n || n === person.name) { setName(person.name); return; }
    try { onSaved(await api.updatePerson(person.id, { name: n })); }
    catch { setName(person.name); }
  };

  return editing ? (
    <input className="person-label editing" value={name} maxLength={40} autoFocus
      onChange={(e) => setName(e.target.value)} onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') { setName(person.name); setEditing(false); }
      }} />
  ) : (
    <button className="person-label" title="click to rename" onClick={() => setEditing(true)}>{person.name}</button>
  );
}
