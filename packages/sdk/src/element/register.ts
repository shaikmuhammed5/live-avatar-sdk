import { LiveAvatarElement } from "./live-avatar.js";

export { LiveAvatarElement };

if (typeof customElements !== "undefined" && !customElements.get("live-avatar")) {
  customElements.define("live-avatar", LiveAvatarElement);
}
