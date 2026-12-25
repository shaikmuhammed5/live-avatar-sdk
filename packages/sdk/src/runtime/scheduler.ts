export type FrameCallback = (now: number, dt: number) => void;

const MAX_DT = 0.1;
const subscribers = new Set<FrameCallback>();
let handle: number | null = null;
let last: number | null = null;

export function clampDt(dt: number): number {
  return Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_DT) : 0;
}

function tick(now: number): void {
  const dt = last === null ? 0 : clampDt((now - last) / 1000);
  if (Number.isFinite(now)) last = now;
  handle = requestAnimationFrame(tick);
  for (const cb of subscribers) {
    try {
      cb(now, dt);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

function stop(): void {
  if (handle !== null) cancelAnimationFrame(handle);
  handle = null;
  last = null;
}

/** One shared requestAnimationFrame loop for every avatar on the page; dt is in seconds, clamped to [0, 0.1]. */
export function subscribeFrame(cb: FrameCallback): () => void {
  const entry: FrameCallback = (now, dt) => cb(now, dt);
  subscribers.add(entry);
  if (handle === null) handle = requestAnimationFrame(tick);
  return () => {
    if (!subscribers.delete(entry)) return;
    if (subscribers.size === 0) stop();
  };
}
