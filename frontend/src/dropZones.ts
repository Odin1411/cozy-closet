/**
 * Where a dragged garment can be dropped. All drags in the app are pointer-tracked (no browser
 * drag-and-drop, which hands the drag to the OS and can silently fail there), so drop targets
 * are found by checking the pointer against these elements' boxes.
 * padX/padY grow a box (the mannequin's drop area is bigger than the figure); they must match
 * the glow sizes in styles.css. While hovered, the element gets `cls` (the glow + label).
 */
export const ZONES = {
  closet: { selector: '.closet', cls: 'drop-back', padX: 0, padY: 0 },        // put it back
  mannequin: { selector: '.form-box', cls: 'drop-dress', padX: 30, padY: 60 }, // put it on
  table: { selector: '.tabletop', cls: 'drop-place', padX: 0, padY: 0 },      // lay it on the table
} as const;
export type Zone = keyof typeof ZONES;

/** The first of `zones` the point (screen pixels) is over, or null. */
export function zoneAt(x: number, y: number, zones: readonly Zone[]): Zone | null {
  for (const z of zones) {
    const { selector, padX, padY } = ZONES[z];
    const r = document.querySelector(selector)?.getBoundingClientRect();
    if (r && x >= r.left - padX && x <= r.right + padX && y >= r.top - padY && y <= r.bottom + padY) return z;
  }
  return null;
}

/** Light up `hovered` (and switch off the others in `zones`). */
export function highlightZone(hovered: Zone | null, zones: readonly Zone[]) {
  for (const z of zones) document.querySelector(ZONES[z].selector)?.classList.toggle(ZONES[z].cls, z === hovered);
}
