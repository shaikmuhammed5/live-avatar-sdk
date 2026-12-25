import { AvatarError, toAvatarError } from "../core/errors.js";
import { removeBackground, type BackgroundResult } from "./background.js";
import type { Pixels } from "./pixels.js";

export type PixelJobKind = "background";

export interface PixelJob {
  readonly kind: PixelJobKind;
  readonly px: Pixels;
  readonly lm640: Float32Array;
}

export interface PixelRequest extends PixelJob {
  readonly id: number;
}

export type PixelReply =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly message: string };

export interface RunPixelOptions {
  readonly inline?: boolean;
}

interface Pending {
  readonly job: PixelJob;
  readonly resolve: (value: BackgroundResult) => void;
  readonly reject: (reason: unknown) => void;
}

let worker: Worker | undefined;
let broken = false;
let ready = false;
let nextId = 0;
const pending = new Map<number, Pending>();

function runInline(job: PixelJob): BackgroundResult {
  return removeBackground(job.px, job.lm640);
}

function settleInline(p: Pending): void {
  try {
    p.resolve(runInline(p.job));
  } catch (cause) {
    p.reject(toAvatarError(cause, "CREATE_FAILED", "background removal failed"));
  }
}

function drainPending(): readonly Pending[] {
  const jobs = [...pending.values()];
  pending.clear();
  worker?.terminate();
  worker = undefined;
  return jobs;
}

function onFailure(cause?: unknown): void {
  if (!ready) {
    broken = true;
    drainPending().forEach(settleInline);
    return;
  }
  drainPending().forEach((p) => p.reject(new AvatarError("CREATE_FAILED", "pixel worker failed", { cause })));
}

function refreeze(result: unknown): BackgroundResult {
  const bg = result as BackgroundResult;
  return Object.freeze({ ...bg, pixels: Object.freeze(bg.pixels) });
}

function onReply({ data }: MessageEvent<PixelReply>): void {
  ready = true;
  const p = pending.get(data.id);
  if (!p) return;
  pending.delete(data.id);
  if (data.ok) p.resolve(refreeze(data.result));
  else p.reject(new AvatarError("CREATE_FAILED", `background removal failed: ${data.message}`));
}

function getWorker(): Worker | undefined {
  if (broken || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return undefined;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./pixel-worker.ts", import.meta.url), { type: "module" });
  } catch {
    broken = true;
    return undefined;
  }
  worker.onmessage = onReply;
  worker.onerror = onFailure;
  worker.onmessageerror = onFailure;
  return worker;
}

function post(target: Worker, job: PixelJob): Promise<BackgroundResult> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const data = new Uint8ClampedArray(job.px.data);
    const request: PixelRequest = { id, kind: job.kind, px: { data, width: job.px.width, height: job.px.height }, lm640: job.lm640 };
    pending.set(id, { job, resolve, reject });
    try {
      target.postMessage(request, [data.buffer]);
    } catch (cause) {
      onFailure(cause);
    }
  });
}

export function isPixelWorkerReady(): boolean {
  return ready && !broken;
}

export function runPixelJob(job: PixelJob, opts: RunPixelOptions = {}): Promise<BackgroundResult> {
  const target = opts.inline ? undefined : getWorker();
  if (target) return post(target, job);
  return new Promise((resolve, reject) => settleInline({ job, resolve, reject }));
}
