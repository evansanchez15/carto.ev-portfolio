// Where the photo editor's grid puts each photo, worked out from the photos' shapes alone. The
// layout view matches the /photography grid (same columns, gaps and widths); compact is rows of
// squares.
import { splitColumns } from "@/app/photography/balance";

export type Mode = "layout" | "compact";
export type Shape = { ref: string; width: number; height: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

/** Between columns, and between frames in a column (the site's 8px gap + 8px margin). */
const GAP = 8;
const FRAME_GAP = 16;
const COMPACT_MIN = 150;

/** Each photo's place in a grid `width` px wide. `single` is the site's one-column phone layout. */
export function layoutGrid(photos: Shape[], columns: string, mode: Mode, width: number, single: boolean) {
  const rects = new Map<string, Rect>();
  let height = 0;
  if (mode === "compact") {
    const cols = Math.max(1, Math.floor((width + GAP) / (COMPACT_MIN + GAP)));
    const size = (width - GAP * (cols - 1)) / cols;
    photos.forEach((p, i) => {
      const y = Math.floor(i / cols) * (size + GAP);
      rects.set(p.ref, { x: (i % cols) * (size + GAP), y, w: size, h: size });
      height = y + size;
    });
    return { rects, height };
  }
  const split = single ? [photos] : splitColumns(photos, columns).map((c) => c.map(({ photo }) => photo));
  const w = single ? width : (width - GAP) / 2;
  split.forEach((column, c) => {
    let y = 0;
    for (const p of column) {
      const h = (w * p.height) / p.width;
      rects.set(p.ref, { x: c * (w + GAP), y, w, h });
      y += h + FRAME_GAP;
    }
    height = Math.max(height, y);
  });
  return { rects, height };
}

/** The photo at `point`, or the nearest one if it's in a gap between photos; null further away. */
export function photoAt(rects: Map<string, Rect>, point: Point): string | null {
  let best: string | null = null;
  let closest = FRAME_GAP;
  for (const [ref, r] of rects) {
    const dx = Math.max(r.x - point.x, 0, point.x - r.x - r.w);
    const dy = Math.max(r.y - point.y, 0, point.y - r.y - r.h);
    const distance = Math.hypot(dx, dy);
    if (distance < closest) {
      best = ref;
      closest = distance;
    }
  }
  return best;
}
