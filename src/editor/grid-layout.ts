// Where the photo editor's grid puts each photo, worked out from the photos' shapes alone. The
// layout view matches the /photography grid (same balance(), gaps and column widths); compact is
// rows of squares. Knowing every position up front lets the editor preview a drop before it happens.
import { balance } from "@/app/photography/balance";

export type Mode = "layout" | "compact";
export type Shape = { ref: string; width: number; height: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

/** Between columns, and between frames in a column (the site's 8px gap + 8px margin). */
const GAP = 8;
const FRAME_GAP = 16;
const COMPACT_MIN = 150;

/** Each photo's place in a grid `width` px wide. `single` is the site's one-column phone layout. */
export function layoutGrid(photos: Shape[], mode: Mode, width: number, single: boolean) {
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
  const columns = single ? [photos] : balance(photos.map((p) => ({ ...p, image: p }))).map((c) => c.map(({ photo }) => photo));
  const w = single ? width : (width - GAP) / 2;
  columns.forEach((column, c) => {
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

/** `photos` with `moving` (already among them or not) at position `index`. */
export function placeAt<T extends { ref: string }>(photos: T[], moving: T, index: number): T[] {
  const rest = photos.filter((p) => p.ref !== moving.ref);
  return [...rest.slice(0, index), moving, ...rest.slice(index)];
}

const inside = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/**
 * The position to drop at: the one that puts the photo nearest the pointer. `spots[i]` is where the
 * photo would end up at position i, so it lands where it's dropped even though the columns
 * rebalance around it. It stays put while the pointer is on it, so the preview never flickers.
 */
export function nearestSpot(spots: Rect[], point: Point, current: number | null): number {
  if (current !== null && spots[current] && inside(spots[current], point)) return current;
  let best = 0;
  let bestCost = Infinity;
  spots.forEach((r, i) => {
    const dx = Math.max(r.x - point.x, 0, point.x - r.x - r.w);
    const dy = Math.max(r.y - point.y, 0, point.y - r.y - r.h);
    // The closest frame; if the pointer is on several, the one whose middle is closest.
    const cost = dx + dy + Math.abs(r.y + r.h / 2 - point.y) / 1000;
    if (cost < bestCost) {
      best = i;
      bestCost = cost;
    }
  });
  return best;
}
