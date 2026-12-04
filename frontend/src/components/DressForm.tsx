import type { Person } from '../api';

// Head in the 300×540 dress-form space. Its bottom (chin) stays on the neck, so a bigger
// head grows upwards instead of covering the shoulders.
const HEAD = { cx: 150, chin: 68, r: 26 };
const CX = 150; // the body's centre line

/** A person's mannequin body. 1 = the default dress form. */
export type Body = Pick<Person, 'skin_color' | 'shoulder_width' | 'waist_width' | 'hip_width' | 'height'>;
export const DEFAULT_BODY: Body = { skin_color: '#f6e3d6', shoulder_width: 1, waist_width: 1, hip_width: 1, height: 1 };
export const bodyOf = (p: Person | null | undefined): Body => (p ? {
  skin_color: p.skin_color ?? DEFAULT_BODY.skin_color, shoulder_width: p.shoulder_width ?? 1,
  waist_width: p.waist_width ?? 1, hip_width: p.hip_width ?? 1, height: p.height ?? 1,
} : DEFAULT_BODY);

/** Darken a #rrggbb colour by `amt` (0..1) — for shading and outlines from one skin colour. */
const shade = (hex: string, amt: number) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.round(v * (1 - amt)).toString(16).padStart(2, '0');
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
};

/**
 * Cute dress-form silhouette in the same 300×540 space as SLOTS, shaped by `body`:
 * shoulders, waist and hips widen the outline around the centre line (the waist also follows the other two a bit),
 * arms move out with the shoulders, legs with the hips. Height is applied by the caller
 * (it scales the whole figure, garments included). The face, if any, is clipped into the head.
 */
export function DressForm({ body, faceUrl, headScale, personName, onHeadClick, onHeadWheel, clipId = 'head-clip' }: {
  body: Body; faceUrl: string | null; headScale: number; personName: string | null;
  onHeadClick?: () => void; onHeadWheel?: (zoomIn: boolean) => void;
  clipId?: string; // must be unique per page (the preview in the person dialog uses its own)
}) {
  const s = body.shoulder_width, h = body.hip_width;
  // waist: follows shoulders and hips gently, then its own slider on top
  const w = (1 + ((s - 1) + (h - 1)) / 3) * body.waist_width;
  const X = (x: number, k: number) => CX + (x - CX) * k;
  const armShift = X(95, s) - 95; // arms keep their thickness and just move out/in
  const legOut = 1 + (h - 1) * 0.5;

  const skin = body.skin_color, skinShade = shade(skin, 0.035), outline = shade(skin, 0.08);
  const r = HEAD.r * headScale;
  const cy = HEAD.chin - r;

  const torso = `M${X(95, s)} 92 Q150 72 ${X(205, s)} 92 L${X(196, s)} 150 Q${X(180, w)} 200 ${X(182, w)} 215 `
    + `L${X(192, h)} 262 Q150 276 ${X(108, h)} 262 L${X(118, w)} 215 Q${X(120, w)} 200 ${X(104, s)} 150 Z`;
  const legs = `M${X(112, h)} 262 L${X(124, legOut)} 470 L144 470 L150 300 L156 470 L${X(176, legOut)} 470 L${X(188, h)} 262 Z`;
  const arms = `M${95 + armShift} 92 L${72 + armShift} 210 L${84 + armShift} 212 L${108 + armShift} 120 `
    + `M${205 - armShift} 92 L${228 - armShift} 210 L${216 - armShift} 212 L${192 - armShift} 120`;

  return (
    <svg className="dressform" viewBox="0 0 300 540">
      <defs>
        <clipPath id={clipId}><circle cx={HEAD.cx} cy={cy} r={r} /></clipPath>
      </defs>
      <ellipse cx="150" cy="520" rx="70" ry="12" fill="#e9cdb8" />
      <rect x="146" y="470" width="8" height="50" rx="4" fill="#c9a58a" />
      <rect x="140" y="64" width="20" height="18" rx="6" fill={skinShade} />
      <path d={torso} fill={skin} stroke={outline} strokeWidth="2" />
      <path d={legs} fill={skinShade} />
      <path d={arms} fill={skinShade} />
      {/* head last, so the neck doesn't cover the chin of the face */}
      <g className={onHeadClick ? 'head' : undefined} onClick={onHeadClick} onPointerDown={(e) => onHeadClick && e.stopPropagation()}
        onWheel={(e) => onHeadWheel?.(e.deltaY < 0)}>
        {onHeadClick && <title>{personName
          ? `${personName} · click for 👥 People · scroll to resize the head`
          : 'click to put someone’s face here (👥 People)'}</title>}
        <circle cx={HEAD.cx} cy={cy} r={r} fill={skin} />
        {faceUrl && (
          <image href={faceUrl} x={HEAD.cx - r} y={cy - r} width={r * 2} height={r * 2}
            clipPath={`url(#${clipId})`} preserveAspectRatio="xMidYMid slice" />
        )}
        <circle className="head-ring" cx={HEAD.cx} cy={cy} r={r} fill="none" stroke={outline} strokeWidth="2" />
      </g>
    </svg>
  );
}

/** Where the feet are, as a CSS transform-origin: height scales the figure from the floor up. */
export const FEET_ORIGIN = '50% 96%';
