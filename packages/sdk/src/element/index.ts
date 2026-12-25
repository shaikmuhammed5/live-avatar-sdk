import type { LiveAvatarElement } from "./register.js";

export { LiveAvatarElement } from "./register.js";

// npm-only: JSR rejects global augmentations, so jsr.json points at register.ts.
declare global {
  interface HTMLElementTagNameMap {
    "live-avatar": LiveAvatarElement;
  }
}
