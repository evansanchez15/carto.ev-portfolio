// The two-column layout of the /photography grid. Shared with the local photo editor (/admin), so
// the editor shows exactly the layout the site will.
//
// Which column each position is in is saved with the photo order (photo-order.json) as a string of
// L and R, one per photo: "LRLLR". Swapping two photos in the editor leaves it alone, so they trade
// places and nothing else moves. Photos with no saved column are placed by shape.

type Shape = { width: number; height: number };

// The 16px between frames, as a fraction of a ~600px column, for the column balancing.
const FRAME_GAP = 16 / 600;

// How many of the last photos are placed by trying every split, rather than one at a time.
const TAIL = 10;
// Cost of putting a tail photo in a different column from the one-at-a-time choice (~30px), so
// the most even split also stays close to reading order.
const MOVE_COST = 0.05;

const heightOf = (p: Shape) => p.height / p.width + FRAME_GAP;

/**
 * Columns of near-equal height, using each photo's shape (no measuring, so the server and the
 * browser agree). Each photo goes to whichever column is shorter so far; that can still leave one
 * tall frame of difference, so the last few try every split and keep the most even. The first two
 * always head the left and right columns, however few photos there are.
 */
export function evenColumns(photos: Shape[]): string {
  const heights = photos.map(heightOf);
  const column: number[] = [];
  const sums = [0, 0];
  heights.forEach((h, i) => {
    column[i] = sums[1] < sums[0] ? 1 : 0;
    sums[column[i]] += h;
  });

  const start = Math.min(photos.length, Math.max(2, photos.length - TAIL));
  const before = [0, 0];
  for (let i = 0; i < start; i++) before[column[i]] += heights[i];
  let best = { cost: Infinity, split: [] as number[] };
  for (let mask = 0; mask < 1 << (photos.length - start); mask++) {
    const split: number[] = [];
    const s = [...before];
    let moved = 0;
    for (let i = start; i < photos.length; i++) {
      const c = (mask >> (i - start)) & 1;
      split.push(c);
      s[c] += heights[i];
      if (c !== column[i]) moved++;
    }
    const cost = Math.abs(s[0] - s[1]) + moved * MOVE_COST;
    if (cost < best.cost) best = { cost, split };
  }
  best.split.forEach((c, j) => (column[start + j] = c));
  return column.map((c) => "LR"[c]).join("");
}

/** The saved columns, made to fit `photos`: any past the end go to the shorter column in turn. */
export function fitColumns(photos: Shape[], saved = ""): string {
  if (!saved) return evenColumns(photos);
  let columns = "";
  const sums = { L: 0, R: 0 };
  photos.forEach((p, i) => {
    const c = saved[i] === "L" || saved[i] === "R" ? saved[i] : sums.R < sums.L ? "R" : "L";
    sums[c as "L" | "R"] += heightOf(p);
    columns += c;
  });
  return columns;
}

/** The saved columns of the photos in `ids` that are still there, so a missing one shifts nothing. */
export const keepColumns = (ids: readonly string[], saved: string, there: (id: string) => boolean) =>
  ids.map((id, i) => (there(id) ? (saved[i] ?? "") : "")).join("");

/** Split photos into the two columns, each photo with its place in the overall order. */
export function splitColumns<T>(photos: T[], columns: string) {
  const split: { photo: T; order: number }[][] = [[], []];
  photos.forEach((photo, order) => split[columns[order] === "R" ? 1 : 0].push({ photo, order }));
  return split;
}
