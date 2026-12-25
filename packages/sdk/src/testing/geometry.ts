export type Tri = readonly [number, number, number];

const FLIP_TOLERANCE = 0.01;

export function triangleList(indices: Uint16Array): Tri[] {
  return Array.from({ length: indices.length / 3 }, (_, t): Tri => [
    indices[t * 3] ?? 0,
    indices[t * 3 + 1] ?? 0,
    indices[t * 3 + 2] ?? 0,
  ]);
}

export function signedArea(positions: Float32Array, [a, b, c]: Tri): number {
  const [ax, ay] = [positions[a * 2] ?? 0, positions[a * 2 + 1] ?? 0];
  const [bx, by] = [positions[b * 2] ?? 0, positions[b * 2 + 1] ?? 0];
  const [cx, cy] = [positions[c * 2] ?? 0, positions[c * 2 + 1] ?? 0];
  return ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
}

export function flippedTriangles(rest: Float32Array, moved: Float32Array, tris: readonly Tri[], minArea = 0): Tri[] {
  return tris.filter((t) => {
    const before = signedArea(rest, t);
    const after = signedArea(moved, t);
    return before * after < 0 && Math.abs(after) > Math.max(minArea, FLIP_TOLERANCE * Math.abs(before));
  });
}

const SAME_POINT = 1e-6;

const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number =>
  Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));

/** True when the closed loop (x, y pairs; repeated consecutive points allowed) has no self-intersection and non-zero area. */
export function isSimplePolygon(loop: Float32Array): boolean {
  const pts: [number, number][] = [];
  for (let i = 0; i < loop.length; i += 2) {
    const p: [number, number] = [loop[i] ?? 0, loop[i + 1] ?? 0];
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > SAME_POINT) pts.push(p);
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first && last && pts.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= SAME_POINT) pts.pop();
  const n = pts.length;
  if (n < 3) return false;
  const area = pts.reduce((s, [x, y], i) => s + x * (pts[(i + 1) % n]?.[1] ?? 0) - (pts[(i + 1) % n]?.[0] ?? 0) * y, 0);
  if (Math.abs(area) <= SAME_POINT) return false;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const [a, b, c, d] = [i, i + 1, j, j + 1].map((k) => pts[k % n] ?? [0, 0]) as [[number, number], [number, number], [number, number], [number, number]];
      const crosses =
        orient(a[0], a[1], b[0], b[1], c[0], c[1]) * orient(a[0], a[1], b[0], b[1], d[0], d[1]) <= 0 &&
        orient(c[0], c[1], d[0], d[1], a[0], a[1]) * orient(c[0], c[1], d[0], d[1], b[0], b[1]) <= 0;
      if (crosses) return false;
    }
  }
  return true;
}
