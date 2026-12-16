// The two-column layout of the /photography grid. Shared with the local photo editor (/admin), so
// the editor shows exactly the layout the site will.

// The 16px between frames, as a fraction of a ~600px column, for the column balancing.
const FRAME_GAP = 16 / 600;

// How many of the last photos are placed by trying every split, rather than one at a time.
const TAIL = 10;
// Cost of putting a tail photo in a different column from the one-at-a-time choice (~30px), so
// the most even split also stays close to reading order.
const MOVE_COST = 0.05;

/**
 * Split photos into two columns of near-equal height, using each photo's shape (no measuring,
 * so the server and the browser agree). Each photo goes to whichever column is shorter so far;
 * that can still leave one tall frame of difference, so the last few try every split and keep
 * the most even. The first two always head the left and right columns, however few photos there are.
 */
export function balance<T extends { image: { width: number; height: number } }>(photos: T[]) {
  const heights = photos.map((p) => p.image.height / p.image.width + FRAME_GAP);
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

  const columns: { photo: T; order: number }[][] = [[], []];
  photos.forEach((photo, order) => columns[column[order]].push({ photo, order }));
  return columns;
}
