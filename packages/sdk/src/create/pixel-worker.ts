import { removeBackground } from "./background.js";
import type { PixelReply, PixelRequest } from "./run-pixels.js";

interface WorkerScope {
  onmessage: ((event: MessageEvent<PixelRequest>) => void) | null;
  postMessage(message: PixelReply, transfer: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = ({ data: { id, px, lm640 } }) => {
  try {
    const result = removeBackground(px, lm640);
    scope.postMessage({ id, ok: true, result }, [result.pixels.data.buffer as ArrayBuffer]);
  } catch (cause) {
    scope.postMessage({ id, ok: false, message: cause instanceof Error ? cause.message : String(cause) }, []);
  }
};
