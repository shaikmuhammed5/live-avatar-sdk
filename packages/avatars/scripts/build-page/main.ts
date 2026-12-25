import { createAvatarFromPhoto } from "../../../sdk/src/create/index";
import { bottomGap, sideCut } from "../framing.mjs";

interface BuildResult {
  readonly ok: boolean;
  readonly manifest?: unknown;
  readonly ext?: string;
  readonly imageBase64?: string;
  readonly bottomGap?: number;
  readonly sideCut?: { readonly side: string; readonly rows: number; readonly inset: number };
  readonly reasons?: readonly string[];
  readonly error?: string;
}

interface SheetItem {
  readonly id: string;
  readonly mime: string;
  readonly base64: string;
}

const BASE64_CHUNK = 0x8000;
const TILE = 192;
const LABEL_HEIGHT = 18;
const COLUMNS = 9;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
}

async function measureFraming(blob: Blob): Promise<Pick<BuildResult, "bottomGap" | "sideCut">> {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3] ?? 0;
  return { bottomGap: bottomGap(alpha, width, height), sideCut: sideCut(alpha, width, height) };
}

async function build(file: File, name: string): Promise<BuildResult> {
  try {
    const result = await createAvatarFromPhoto(file, { removeBackground: true, name });
    if (!result.ok) return { ok: false, reasons: result.reasons.map((r) => r.code) };
    const bytes = new Uint8Array(await result.image.blob.arrayBuffer());
    const framing = await measureFraming(result.image.blob);
    return { ok: true, manifest: result.manifest, ext: result.image.ext, imageBase64: toBase64(bytes), ...framing };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function loadBitmap(item: SheetItem): Promise<ImageBitmap> {
  const bin = Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0));
  return createImageBitmap(new Blob([bin], { type: item.mime }));
}

const THUMB_SIZE = 256;
const THUMB_QUALITY = 0.85;

async function renderThumb(base64: string, mime: string): Promise<string> {
  const bin = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bin], { type: mime }), {
    resizeWidth: THUMB_SIZE,
    resizeHeight: THUMB_SIZE,
    resizeQuality: "high",
  });
  const canvas = new OffscreenCanvas(THUMB_SIZE, THUMB_SIZE);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: THUMB_QUALITY });
  if (blob.type !== "image/webp") throw new Error(`thumbnail encoded as ${blob.type}, expected image/webp`);
  return toBase64(new Uint8Array(await blob.arrayBuffer()));
}

async function renderSheet(items: readonly SheetItem[]): Promise<string> {
  const rows = Math.ceil(items.length / COLUMNS);
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS * TILE;
  canvas.height = rows * (TILE + LABEL_HEIGHT);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#3a3f47";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "11px monospace";
  ctx.textBaseline = "middle";
  for (const [i, item] of items.entries()) {
    const x = (i % COLUMNS) * TILE;
    const y = Math.floor(i / COLUMNS) * (TILE + LABEL_HEIGHT);
    ctx.drawImage(await loadBitmap(item), x, y, TILE, TILE);
    ctx.fillStyle = "#e6e8eb";
    ctx.fillText(item.id, x + 4, y + TILE + LABEL_HEIGHT / 2, TILE - 8);
  }
  return canvas.toDataURL("image/png");
}

const input = document.getElementById("file") as HTMLInputElement;
const nameInput = document.getElementById("name") as HTMLInputElement;
const status = document.getElementById("status")!;
const win = window as unknown as Record<string, unknown>;

input.addEventListener("change", async () => {
  const file = input.files?.[0];
  if (!file) return;
  win.__result = await build(file, nameInput.value);
  status.textContent = `done ${file.name}`;
  win.__seq = ((win.__seq as number | undefined) ?? 0) + 1;
});

win.__renderSheet = renderSheet;
win.__renderThumb = renderThumb;
win.__ready = true;
