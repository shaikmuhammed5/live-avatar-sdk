const SAME_POINT = 1e-4;
export const RIM_VERTS_PER_POINT = 9;

/** Reused index scratch of distinct loop points (grows once if a longer loop appears). */
let kept = new Int32Array(32);
const normal = new Float64Array(4);

function keepDistinct(loop: Float32Array): number {
  const n = loop.length / 2;
  if (kept.length < n) kept = new Int32Array(n);
  let m = 0;
  for (let k = 0; k < n; k += 1) {
    const last = m > 0 ? (kept[m - 1] ?? 0) : -1;
    if (last < 0 || Math.hypot((loop[k * 2] ?? 0) - (loop[last * 2] ?? 0), (loop[k * 2 + 1] ?? 0) - (loop[last * 2 + 1] ?? 0)) > SAME_POINT) kept[m++] = k;
  }
  const [a, z] = [kept[0] ?? 0, kept[m - 1] ?? 0];
  if (m > 1 && Math.hypot((loop[a * 2] ?? 0) - (loop[z * 2] ?? 0), (loop[a * 2 + 1] ?? 0) - (loop[z * 2 + 1] ?? 0)) <= SAME_POINT) m -= 1;
  return m;
}

/** Writes the scaled left normal of segment s (from kept point s to s + 1) into normal[slot * 2]. */
function segmentNormal(loop: Float32Array, m: number, s: number, hw: number, slot: number): void {
  const [a, b] = [kept[s % m] ?? 0, kept[(s + 1) % m] ?? 0];
  const dx = (loop[b * 2] ?? 0) - (loop[a * 2] ?? 0);
  const dy = (loop[b * 2 + 1] ?? 0) - (loop[a * 2 + 1] ?? 0);
  const len = Math.hypot(dx, dy) || 1;
  normal[slot * 2] = (-dy / len) * hw;
  normal[slot * 2 + 1] = (dx / len) * hw;
}

function put(out: Float32Array, at: number, x: number, y: number): void {
  out[at] = x;
  out[at + 1] = y;
}

/**
 * Triangulates a closed stroke of the loop with half width `hw`, like a canvas stroke with bevel joins:
 * a quad per segment and an outer bevel triangle per join. Writes x, y pairs into `out` from float
 * `base` and returns the vertex count (at most `maxVerts`). Overlaps must be resolved by the caller.
 */
export function fillRimTriangles(loop: Float32Array, hw: number, out: Float32Array, base: number, maxVerts: number): number {
  const m = keepDistinct(loop);
  if (m < 2 || maxVerts < m * RIM_VERTS_PER_POINT) return 0;
  for (let s = 0; s < m; s += 1) {
    const [a, b] = [kept[s] ?? 0, kept[(s + 1) % m] ?? 0];
    const [ax, ay, bx, by] = [loop[a * 2] ?? 0, loop[a * 2 + 1] ?? 0, loop[b * 2] ?? 0, loop[b * 2 + 1] ?? 0];
    segmentNormal(loop, m, s, hw, 0);
    segmentNormal(loop, m, s + 1, hw, 1);
    const [nx, ny, mx, my] = [normal[0] ?? 0, normal[1] ?? 0, normal[2] ?? 0, normal[3] ?? 0];
    const o = base + s * RIM_VERTS_PER_POINT * 2;
    put(out, o, ax + nx, ay + ny);
    put(out, o + 2, ax - nx, ay - ny);
    put(out, o + 4, bx + nx, by + ny);
    put(out, o + 6, ax - nx, ay - ny);
    put(out, o + 8, bx - nx, by - ny);
    put(out, o + 10, bx + nx, by + ny);
    const side = nx * my - ny * mx > 0 ? -1 : 1;
    put(out, o + 12, bx, by);
    put(out, o + 14, bx + side * nx, by + side * ny);
    put(out, o + 16, bx + side * mx, by + side * my);
  }
  return m * RIM_VERTS_PER_POINT;
}
