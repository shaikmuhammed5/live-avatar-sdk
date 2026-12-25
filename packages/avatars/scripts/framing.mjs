/** Largest transparent band (px at the 640 crop) allowed under the torso; more and the body visibly floats. */
export const MAX_BOTTOM_GAP = 14;
/** A body edge that stays within SIDE_CUT_JITTER px for SIDE_CUT_ROWS rows up from the bottom, SIDE_CUT_INSET px or more
 * inside the frame, is the source photo's border cutting through a shoulder, not a natural shoulder line. */
export const SIDE_CUT_ROWS = 30;
export const SIDE_CUT_INSET = 15;
const SIDE_CUT_JITTER = 2;
const OPAQUE = 128;

const isOpaque = (alpha, width, x, y) => alpha[y * width + x] > OPAQUE;

function lowestOpaqueRow(alpha, width, height) {
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) if (isOpaque(alpha, width, x, y)) return y;
  }
  return -1;
}

/** Transparent rows under the lowest clearly opaque row of a width x height alpha plane. */
export function bottomGap(alpha, width, height) {
  return height - 1 - lowestOpaqueRow(alpha, width, height);
}

/** Distance from the given frame side to the first opaque pixel in row y, or undefined for an empty row. */
function edgeInset(alpha, width, y, side) {
  for (let i = 0; i < width; i++) {
    const x = side === "left" ? i : width - 1 - i;
    if (isOpaque(alpha, width, x, y)) return i;
  }
  return undefined;
}

function straightRun(alpha, width, start, side) {
  let lo = edgeInset(alpha, width, start, side);
  if (lo === undefined) return { rows: 0, inset: 0 };
  let hi = lo;
  let rows = 0;
  for (let y = start - 1; y >= 0; y--) {
    const d = edgeInset(alpha, width, y, side);
    if (d === undefined || Math.max(hi, d) - Math.min(lo, d) > SIDE_CUT_JITTER) break;
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
    rows++;
  }
  return { rows, inset: lo };
}

/** The first frame side whose body edge is a straight cut inside the frame, or undefined. */
export function sideCut(alpha, width, height) {
  const start = lowestOpaqueRow(alpha, width, height);
  if (start < 0) return undefined;
  for (const side of ["left", "right"]) {
    const { rows, inset } = straightRun(alpha, width, start, side);
    if (rows >= SIDE_CUT_ROWS && inset >= SIDE_CUT_INSET) return { side, rows, inset };
  }
  return undefined;
}

export function framingProblem({ bottomGap: gap, sideCut: cut }) {
  if (gap > MAX_BOTTOM_GAP) return `torso ends ${gap}px above the frame bottom`;
  if (cut) return `${cut.side} shoulder cut by a straight edge ${cut.inset}px inside the frame (${cut.rows} rows)`;
  return undefined;
}
