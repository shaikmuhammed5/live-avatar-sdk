# live-avatar-sdk

Client-side talking avatars for the web. Pick one of the built-in avatars by id and it becomes a live face that lip-syncs to any audio you play, with optional viseme timing for crisper consonants. Rendering is WebGL2 with a Canvas 2D fallback. There is no video stream and no server.

## Install

```sh
npm install live-avatar-sdk
```

React is an optional peer dependency (React 19). Entry points:

| Import | What it holds |
| --- | --- |
| `live-avatar-sdk` | `createAvatar`, `loadAvatar`, the avatar catalog (`listAvatars` and friends), `AvatarError` and the core types |
| `live-avatar-sdk/react` | `<LiveAvatar>` and `useLiveAvatar` |
| `live-avatar-sdk/element` | the `<live-avatar>` custom element (registers itself on import) |
| `live-avatar-sdk/visemes` | viseme timeline helpers and TTS adapters |

## Choose an avatar

The SDK ships a catalog of built-in avatars. Each has an id of the form `{category}-{region}-{f|m}-{n}`, for example `real-as-f-13` (photoreal, Asia, female, number 13). Pass the id wherever an avatar is expected: `createAvatar`, `loadAvatar`, `swapAvatar`, the `avatar` prop of `<LiveAvatar>` and the `src` attribute of `<live-avatar>`.

```ts
import { listAvatars } from "live-avatar-sdk";

listAvatars();                                   // every built-in avatar
listAvatars({ gender: "female" });               // "female" or "male"
listAvatars({ region: "as" });                   // a region code
listAvatars({ category: "real" });               // "real" (photoreal) or "stylized"
listAvatars({ gender: "male", region: "eu" });   // both filters
```

Each entry is `{ id, name, gender, region, regionName, variant, category }`, for example `{ id: "stylized-as-f-1", name: "Asia Female 1", gender: "female", region: "as", regionName: "Asia", variant: 1, category: "stylized" }`. `category` is `"real"` for photoreal portraits and `"stylized"` for the softer, stylized-like starters; `CATEGORY_NAMES` maps each to a label. Every id starts with its category (`real-as-f-13`, `stylized-eu-m-3`), so you can tell the look from the id alone. Ids without the category (`as-f-13`, from 0.1) still resolve to the same avatar. Region codes: `af` Africa, `as` Asia, `eu` Europe, `na` North America, `oc` Oceania and `sa` South America. `REGION_NAMES` maps each code to its name. In this release the catalog covers `af`, `as`, `eu` and `sa`; `na` and `oc` have no avatars yet, so filtering by them returns an empty list. Other helpers: `getAvatarInfo(id)` returns the entry or `undefined`, `isAvatarId(value)` tells an id from a URL, `avatarManifestUrl(id, base?)` gives the manifest URL an id resolves to, and `avatarThumbnailUrl(id, base?)` gives a 256px WebP preview (about 10 KB, against about 55 KB for the full portrait) for pickers and lists.

An id that is not in the catalog rejects with `INVALID_INPUT`. Any other string is still treated as a manifest URL.

By default the avatar files load from the jsDelivr CDN, from the `live-avatar-avatars` npm package at the version this SDK was built against (`DEFAULT_AVATAR_BASE`). To serve them yourself, install `live-avatar-avatars`, copy its `realistic/` folder to your static host and pass the folder that contains it as `avatarBase`:

```ts
await createAvatar({ container, avatar: "real-as-f-13", avatarBase: "/static/avatars/" });
// loads /static/avatars/realistic/as-f-13/avatar.json
```

`avatarBase` is also an option of `loadAvatar`, a prop of `<LiveAvatar>` and the `avatar-base` attribute of `<live-avatar>`. An empty `avatarBase` in the JavaScript and React APIs rejects with `INVALID_INPUT` when a built-in id is loaded (in React it reaches `onError`); leave it out to use the CDN. An empty `avatar-base` attribute on the element counts as absent and falls back to the CDN. `swapAvatar` reuses the `avatarBase` given to `createAvatar`. The host must send CORS headers if it is on another origin.

## Quick start: vanilla

```ts
import { createAvatar } from "live-avatar-sdk";

const avatar = await createAvatar({
  container: document.getElementById("stage")!,
  avatar: "real-as-f-13",
  size: 384,
});

const audio = document.querySelector("audio")!;
avatar.attachAudio(audio);
avatar.on("error", (error) => reportError(error.code, error.message));
audio.play();
```

`avatar` can be a built-in avatar id, a manifest URL, a manifest object or a loaded bundle. For a manifest object with a relative image path, pass `baseUrl` (and `fetch` if you need custom requests); both are also used by `swapAvatar`. `attachAudio` accepts an `HTMLMediaElement`, a `MediaStream` or an `AudioNode`. A media element keeps playing through the speakers; a stream is only analysed. `attachMicrophone(stream)` drives listening reactions such as nods. Call `destroy()` when you are done.

Events: `ready`, `error` (an `AvatarError`), `rendererfallback` (`{ reason: "context-lost" }` or `{ reason: "init-failed", error }`) and `statechange` (`"idle" | "listening" | "talking"`). `on()` is typed through `AvatarEventMap` and returns an unsubscribe function.

## Quick start: React

```tsx
import { LiveAvatar } from "live-avatar-sdk/react";

export function Coach({ audioRef }: { audioRef: React.RefObject<HTMLAudioElement | null> }) {
  return <LiveAvatar avatar="real-as-f-13" audio={audioRef} size={384} onError={(e) => showError(e.code)} />;
}
```

A new `avatar` value swaps the face with a crossfade; a new `renderer`, `size` or `avatarBase` recreates it. Setting `visemes` to `null` clears the timeline. Failures from loading, swapping or attaching audio reach `onError` instead of crashing the tree. `useLiveAvatar(ref, options)` gives you the same runtime handle (`LiveAvatarHandle`) for custom layouts. The React entry ships with a `"use client"` directive, so it works from Server Component trees.

## Quick start: custom element

```html
<script type="module">
  import "live-avatar-sdk/element";
  const el = document.querySelector("live-avatar");
  el.addEventListener("ready", () => el.attachAudio(document.querySelector("audio")));
</script>
<live-avatar src="real-as-f-13" size="384"></live-avatar>
```

Attributes: `src` (an avatar id or a manifest URL), `renderer` (`auto`, `webgl` or `canvas2d`), `size` and `avatar-base`. Changing `src` swaps the face; changing `renderer`, `size` or `avatar-base` recreates it. The element has `attachAudio`, `attachMicrophone`, `setVisemes`, `pushVisemes` and `clearVisemes`, and re-dispatches the runtime events as DOM events.

## Visemes

Audio alone drives the mouth. If your TTS gives timing data, visemes sharpen closures such as b, m and p:

```ts
import { fromAzureVisemes, fromElevenLabsAlignment, fromPhonemes } from "live-avatar-sdk/visemes";

avatar.setVisemes(fromElevenLabsAlignment(response.alignment), () => audio.currentTime);
avatar.pushVisemes(moreEvents); // streaming: append as chunks arrive
avatar.clearVisemes();
```

A timeline is a list of `{ t, viseme, weight? }` events in seconds. The clock is optional: without one the SDK uses the attached media element's `currentTime`, and otherwise the time since `setVisemes` (or the first `pushVisemes`). Input is treated as untrusted: invalid events are dropped and non-array input gives an empty timeline.

## Behavior and limits

- **Live WebGL avatars:** browsers cap live WebGL contexts (about 16 per page), so the soft limit is 8 live WebGL avatars. With `renderer: "auto"` the ninth and later use Canvas 2D. `destroy()` frees a slot.
- **Head motion on opaque backdrops:** on a cut-out portrait the whole head (hair included) moves. On a portrait that keeps its backdrop, only an ellipse around the face moves with the head; the backdrop and any hair outside that ellipse stay still.
- **Rendering pauses** while the avatar is offscreen or the tab is hidden.
- **Behavior options:** `behavior` takes any subset of `blink`, `gaze`, `idleMotion`, `nodStrength`, `seed` and `audio` (the FFT tuning, merged over the defaults). An invalid `nodStrength` or `audio` tuning rejects with `INVALID_INPUT`.

## Browser support

- WebGL2 is preferred. If it is missing, fails to start, or its context is lost and not restored, the avatar switches to Canvas 2D and emits `rendererfallback`.
- Rendering uses `OffscreenCanvas` for scratch surfaces where it exists and falls back to a document canvas.
- Reading the hair contour needs `OffscreenCanvas` and a same-origin (or CORS-enabled) image. Without them the head area falls back to the ellipse described above.
- Audio starts suspended until the first user gesture in most browsers; the SDK resumes its `AudioContext` on the first pointer or key event.
