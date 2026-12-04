import { useEffect, useRef, useState } from 'react';
import { Circle, Group, Image as KImage, Layer, Stage, Text, Transformer } from 'react-konva';
import type Konva from 'konva';
import useImage from 'use-image';
import { api, mediaUrl } from '../api';
import { highlightZone, zoneAt } from '../dropZones';
import { loadTableBg, TableBackgroundPicker, tableBgCss, type TableBg } from './TableBackground';
import { useCloset, useItemMap } from '../store';
import { nodeToPng, PhotoModal } from './PhotoModal';
import { SavePlanModal } from './SavePlanModal';
import { ConfirmModal } from './ConfirmModal';
import { emojiCanvas, initialCanvas, StickerTray, type StickerDrop } from './StickerTray';
import type { Board, Placement } from '../types';

const BASE_W = 140;   // px width of a piece of clothing at scale 1
const STICKER_W = 80; // … of an emoji sticker
const FACE_W = 90;    // … of a face
const ROT_R = 11;   // ↻ rotate handle radius
const ROT_GAP = 12; // how far outside the box's corner it sits

/** From the table an item can go back to the wardrobe or onto the mannequin. */
const OUT_ZONES = ['closet', 'mannequin'] as const;
type DropTarget = (typeof OUT_ZONES)[number];
const dropTargetAt = (evt: MouseEvent | TouchEvent | PointerEvent): DropTarget | null => {
  const pt = 'changedTouches' in evt ? evt.changedTouches[0] : evt;
  return pt ? (zoneAt(pt.clientX, pt.clientY, OUT_ZONES) as DropTarget | null) : null;
};
const highlight = (hovered: DropTarget | null) => highlightZone(hovered, OUT_ZONES);

/** One thing on the table: a picture from the media folder (`src` URL) or one drawn on a canvas (stickers). */
function PlacedItem({ p, src, baseW = BASE_W, selected, onSelect, onChange, onDropOut, onRemove }: {
  p: Placement; src: string | HTMLCanvasElement; baseW?: number; selected: boolean; onSelect: () => void;
  onChange: (p: Placement) => void;
  onDropOut: (where: DropTarget) => void; // dropped on the wardrobe or the mannequin
  onRemove: () => void; // double-click: off the table
}) {
  const [loaded] = useImage(typeof src === 'string' ? src : '', 'anonymous'); // anonymous -> snapshot export works
  const img = typeof src === 'string' ? loaded : src;
  const W = baseW; // width at scale 1
  const ref = useRef<Konva.Image>(null);
  const tr = useRef<Konva.Transformer>(null);
  // where the item is *right now*, also mid-drag/scale/rotate, so the ↻ handle can follow it
  const [live, setLive] = useState({ x: p.x, y: p.y, scale: p.scale, rotation: p.rotation });
  const rot = useRef<{ cx: number; cy: number; start: number; rotation: number } | null>(null);

  useEffect(() => setLive({ x: p.x, y: p.y, scale: p.scale, rotation: p.rotation }), [p.x, p.y, p.scale, p.rotation]);
  useEffect(() => {
    if (selected && tr.current && ref.current) {
      tr.current.nodes([ref.current]);
      tr.current.getLayer()?.batchDraw();
    }
  }, [selected]);

  const syncFromNode = () => {
    const n = ref.current;
    if (n) setLive({ x: n.x(), y: n.y(), scale: n.scaleY(), rotation: n.rotation() }); // scaleY: scaleX is negative when flipped
  };

  const h = img ? (img.height / img.width) * W : W;
  // ↻ handle: the box's top-right corner (rotated with the item), just outside it
  const hw = (W * live.scale) / 2 + ROT_GAP;
  const hh = (h * live.scale) / 2 + ROT_GAP;
  const rad = (live.rotation * Math.PI) / 180;
  const handle = { x: live.x + hw * Math.cos(rad) + hh * Math.sin(rad), y: live.y + hw * Math.sin(rad) - hh * Math.cos(rad) };
  // ⇆ handle: the top-left corner, the mirror image of the ↻ one
  const flipAt = { x: live.x - hw * Math.cos(rad) + hh * Math.sin(rad), y: live.y - hw * Math.sin(rad) - hh * Math.cos(rad) };
  const angleTo = (pt: { x: number; y: number }, c: { cx: number; cy: number }) => Math.atan2(pt.y - c.cy, pt.x - c.cx);

  return (
    <>
      <KImage
        ref={ref}
        image={img}
        x={p.x} y={p.y} width={W} height={h}
        offsetX={W / 2} offsetY={h / 2}
        scaleX={p.flip ? -p.scale : p.scale} scaleY={p.scale} rotation={p.rotation}
        shadowColor="#6b4a3a" shadowBlur={8} shadowOpacity={0.18} shadowOffsetY={4}
        draggable
        onMouseDown={onSelect}
        onTap={onSelect}
        onDblClick={onRemove}
        onDblTap={onRemove}
        onDragMove={(e) => {
          const over = dropTargetAt(e.evt);
          highlight(over);
          e.target.opacity(over ? 0.4 : 1);
          syncFromNode();
        }}
        onDragEnd={(e) => {
          highlight(null);
          const over = dropTargetAt(e.evt);
          if (over) return onDropOut(over);
          e.target.opacity(1);
          onChange({ ...p, x: e.target.x(), y: e.target.y() });
        }}
        onTransform={syncFromNode}
        onTransformEnd={() => {
          const n = ref.current!;
          onChange({ ...p, x: n.x(), y: n.y(), scale: Math.abs(n.scaleY()), rotation: n.rotation() });
        }}
      />
      {selected && (
        <>
          {/* corners scale; rotating is done with our own ↻ handle (Konva's sits top-centre) */}
          <Transformer ref={tr} keepRatio rotateEnabled={false} borderStroke="#e88aa6" anchorStroke="#e88aa6"
            anchorCornerRadius={6} enabledAnchors={['top-left', 'top-right', 'bottom-left', 'bottom-right']} />
          <Group
            x={handle.x} y={handle.y} draggable
            onMouseEnter={(e) => { e.target.getStage()!.container().style.cursor = 'grab'; }}
            onMouseLeave={(e) => { e.target.getStage()!.container().style.cursor = ''; }}
            onDragStart={(e) => {
              const c = { cx: live.x, cy: live.y };
              rot.current = { ...c, start: angleTo(e.target.getStage()!.getPointerPosition()!, c), rotation: live.rotation };
            }}
            onDragMove={(e) => {
              const r0 = rot.current;
              const pt = e.target.getStage()!.getPointerPosition();
              if (!r0 || !pt) return;
              let r = r0.rotation + ((angleTo(pt, r0) - r0.start) * 180) / Math.PI;
              if (e.evt.shiftKey) r = Math.round(r / 15) * 15; // shift = snap to 15°
              ref.current?.rotation(r);
              tr.current?.forceUpdate();
              setLive((l) => ({ ...l, rotation: r }));
            }}
            onDragEnd={() => {
              rot.current = null;
              onChange({ ...p, rotation: ref.current?.rotation() ?? p.rotation });
            }}
          >
            <Circle radius={ROT_R} fill="#fff" stroke="#e88aa6" strokeWidth={2}
              shadowColor="#6b4a3a" shadowBlur={4} shadowOpacity={0.2} />
            <Text text="↻" fontSize={15} fontStyle="bold" fill="#e88aa6" width={ROT_R * 2} align="center"
              x={-ROT_R} y={-8} listening={false} />
          </Group>
          {/* ⇆ flip: a click mirrors it left ↔ right */}
          <Group x={flipAt.x} y={flipAt.y}
            onMouseEnter={(e) => { e.target.getStage()!.container().style.cursor = 'pointer'; }}
            onMouseLeave={(e) => { e.target.getStage()!.container().style.cursor = ''; }}
            onMouseDown={(e) => { e.cancelBubble = true; }}
            onClick={() => onChange({ ...p, flip: !p.flip })} onTap={() => onChange({ ...p, flip: !p.flip })}>
            <Circle radius={ROT_R} fill="#fff" stroke="#e88aa6" strokeWidth={2}
              shadowColor="#6b4a3a" shadowBlur={4} shadowOpacity={0.2} />
            <Text text="⇆" fontSize={14} fontStyle="bold" fill="#e88aa6" width={ROT_R * 2} align="center"
              x={-ROT_R} y={-7} listening={false} />
          </Group>
        </>
      )}
    </>
  );
}

const emptyBoard = (wardrobe_id: number): Board => ({ wardrobe_id, name: '', placements: [] });

/** Free-form mood board: drag cut-outs from the closet (and 🌸 stickers or faces from the tray), move/
 *  scale/rotate, save as a named plan. Drag something onto the wardrobe (or double-click it, or press Delete) to take it off
 *  the table, or a piece of clothing onto the mannequin to put it on (a face: it goes on the mannequin's head). */
export function PlanningTable() {
  const wardrobeId = useCloset((s) => s.wardrobeId);
  const dress = useCloset((s) => s.dress);
  const { people, setPersonId } = useCloset();
  const [bg, setBg] = useState<TableBg>(loadTableBg); // 🎨 background, remembered on this computer
  const byId = useItemMap();
  const [board, setBoard] = useState<Board>(emptyBoard(0));
  const [boards, setBoards] = useState<Board[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 600, h: 480 });
  const [photo, setPhoto] = useState<string | null>(null); // 📸 picture waiting to be cropped and saved
  const [saving, setSaving] = useState<{ preview: string | null } | null>(null); // 💾 dialog (+ a peek at the table)
  const [deleting, setDeleting] = useState(false); // 🗑 "delete this plan?"
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);

  useEffect(() => {
    if (wardrobeId) setBoard((b) => (b.wardrobe_id ? b : { ...b, wardrobe_id: wardrobeId })); // keeps what's on the table
  }, [wardrobeId]);
  useEffect(() => { api.boards().then(setBoards); }, []); // plans are shared by all wardrobes

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selected || (e.target as HTMLElement).closest('input,textarea,select')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') remove(selected);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  // Clicking anywhere outside the table hides the box (inside it, the Stage handles clicks)
  useEffect(() => {
    if (!selected) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setSelected(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [selected]);

  const update =(p: Placement) => setBoard((b) => ({ ...b, placements: b.placements.map((q) => (q.uid === p.uid ? p : q)) }));
  const remove = (uid: string) => {
    setBoard((b) => ({ ...b, placements: b.placements.filter((p) => p.uid !== uid) }));
    setSelected((s) => (s === uid ? null : s));
  };
  const topZ = () => Math.max(0, ...board.placements.map((p) => p.z)) + 1;

  // an item dragged here from the wardrobe (pointer-tracked, arrives through the store)
  const placeRequest = useCloset((s) => s.placeRequest);
  useEffect(() => {
    const stage = stageRef.current;
    if (!placeRequest || !stage) return;
    const r = stage.container().getBoundingClientRect();
    const uid = crypto.randomUUID();
    setBoard((b) => ({
      ...b,
      placements: [...b.placements, { uid, kind: 'item', item_id: placeRequest.itemId, x: placeRequest.x - r.left, y: placeRequest.y - r.top,
        scale: 1, rotation: 0, z: Math.max(0, ...b.placements.map((q) => q.z)) + 1 }],
    }));
    setSelected(uid);
  }, [placeRequest]);

  /** 🌸 A sticker or a face from the tray, at (x, y) on the table (the middle when clicked). */
  const addSticker = (s: StickerDrop, x = size.w / 2, y = size.h / 2) => {
    const uid = crypto.randomUUID();
    setBoard((b) => ({
      ...b,
      placements: [...b.placements, { uid, ...s, x, y, scale: 1, rotation: 0, z: Math.max(0, ...b.placements.map((q) => q.z)) + 1 }],
    }));
    setSelected(uid);
  };
  /** From the 🌸 tray: dropped at a screen point, or (clicked) in the middle. */
  const onTrayAdd = (s: StickerDrop, at?: { x: number; y: number }) => {
    const r = stageRef.current?.container().getBoundingClientRect();
    if (at && r) addSticker(s, at.x - r.left, at.y - r.top);
    else addSticker(s);
  };

  /** What a placement shows: a cut-out, an emoji, or a face. Null = its item / person is gone. */
  const looksOf = (p: Placement): { src: string | HTMLCanvasElement; baseW: number } | null => {
    if (p.kind === 'sticker') return p.emoji ? { src: emojiCanvas(p.emoji), baseW: STICKER_W } : null;
    if (p.kind === 'face') {
      const person = people.find((x) => x.id === p.person_id);
      if (!person) return null;
      return { src: person.face_path ? mediaUrl(person.face_path) : initialCanvas(person.name), baseW: FACE_W };
    }
    const item = p.item_id !== undefined ? byId.get(p.item_id) : undefined;
    return item ? { src: mediaUrl(item.cutout_path), baseW: BASE_W } : null;
  };

  /** 💾 Open the save dialog, with a little picture of the table in it. */
  const openSave = () => {
    setSelected(null);
    setSaving({ preview: null });
    requestAnimationFrame(async () => { // let the selection box disappear first
      const el = wrapRef.current;
      const preview = el ? await nodeToPng(el).catch(() => null) : null;
      setSaving((s) => s && { preview });
    });
  };
  const savePlan = async (name: string, asNew: boolean) => {
    if (!wardrobeId) return;
    const saved = await api.saveBoard({ ...board, wardrobe_id: board.wardrobe_id || wardrobeId, id: asNew ? undefined : board.id, name });
    setBoard(saved);
    setBoards(await api.boards());
  };
  const deletePlan = async () => {
    if (!board.id || !wardrobeId) return;
    await api.deleteBoard(board.id);
    setBoard(emptyBoard(wardrobeId));
    setSelected(null);
    setBoards(await api.boards());
  };

  /** 📸 The table as it looks (background included), to crop and save to the computer. */
  const snapshot = () => {
    setSelected(null);
    requestAnimationFrame(async () => { // let the selection box disappear first
      const el = wrapRef.current;
      if (!el) return;
      try { setPhoto(await nodeToPng(el)); }
      catch (err) { alert(`Couldn’t take the photo: ${err}`); }
    });
  };

  return (
    <section className="table-area">
      <div className="toolbar">
        <select value={board.id ?? ''} onChange={(e) => {
          const b = boards.find((x) => x.id === Number(e.target.value));
          setBoard(b ?? emptyBoard(wardrobeId ?? 0));
          setSelected(null);
        }}>
          <option value="">— new plan —</option>
          {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        {board.id && (
          <button className="pill" title={`delete the plan “${board.name}”`} onClick={() => setDeleting(true)}>🗑</button>
        )}
        <button className="pill" onClick={openSave} title="save the table as a plan">💾 Save</button>
        <button className="pill" onClick={snapshot} title="save a photo of the table to your computer">📸</button>
        <StickerTray onAdd={onTrayAdd} onFace={setPersonId} />
        <TableBackgroundPicker value={bg} onChange={setBg} />
        <button className="pill ghost" onClick={() => { setBoard(emptyBoard(wardrobeId ?? 0)); setSelected(null); }}>Clear</button>
      </div>

      <div className="tabletop" ref={wrapRef} style={{ background: tableBgCss(bg) }}>
        {board.placements.length === 0 && <p className="hint">drag clothes or 🌸 stickers here to play ✿</p>}
        <Stage ref={stageRef} width={size.w} height={size.h}
          onMouseDown={(e) => { if (e.target === e.target.getStage()) setSelected(null); }}>
          <Layer>
            {[...board.placements].sort((a, b) => a.z - b.z).map((p) => {
              const looks = looksOf(p);
              if (!looks) return null; // its item or person was deleted
              return (
                <PlacedItem key={p.uid} p={p} src={looks.src} baseW={looks.baseW} selected={selected === p.uid}
                  onSelect={() => { setSelected(p.uid); update({ ...p, z: topZ() }); }}
                  onChange={update}
                  onRemove={() => remove(p.uid)}
                  onDropOut={(where) => {
                    if (where === 'mannequin') {
                      if (p.kind === 'face' && p.person_id) setPersonId(p.person_id); // their face on the mannequin
                      else if (p.item_id !== undefined && p.kind !== 'sticker') dress(p.item_id);
                    }
                    remove(p.uid); // it moved: off the table either way
                  }} />
              );
            })}
          </Layer>
        </Stage>
      </div>
      {saving && (
        <SavePlanModal name={board.name} saved={!!board.id} preview={saving.preview}
          onSave={savePlan} onClose={() => setSaving(null)} />
      )}
      {deleting && (
        <ConfirmModal title={`Delete the plan “${board.name}”?`} confirmLabel="delete plan"
          onConfirm={deletePlan} onClose={() => setDeleting(false)}>
          <p>The clothes stay in your wardrobe — only this arrangement on the table goes.</p>
          <p className="small">This can’t be undone.</p>
        </ConfirmModal>
      )}
      {photo && <PhotoModal src={photo} fileName={board.name || 'plan'} title="📸 Photo of your table" onClose={() => setPhoto(null)} />}
    </section>
  );
}
