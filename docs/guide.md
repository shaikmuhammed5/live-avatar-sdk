# Guide

Task-by-task instructions for putting a talking avatar on a web page. For every option, event and type, see the reference in [packages/sdk/README.md](../packages/sdk/README.md). For how it works inside, see [architecture.md](architecture.md).

## Install

```sh
npm install live-avatar-sdk
```

React 19 is an optional peer dependency; you only need it for `live-avatar-sdk/react`.

To work from a checkout of this repository instead:

```sh
pnpm install
pnpm build        # builds packages/sdk/dist
```

Pick the entry point for the job.

| You want to | Import from |
| --- | --- |
| Play an avatar from JavaScript | `live-avatar-sdk` |
| Use an HTML tag | `live-avatar-sdk/element` |
| Use React | `live-avatar-sdk/react` |
| Add viseme timing | `live-avatar-sdk/visemes` |

## Choose an avatar

The SDK comes with a catalog of built-in avatars. Each has an id like `as-f-1`: a region code, `f` or `m`, and a number. Pass the id as `avatar`:

```ts
import { createAvatar } from "live-avatar-sdk";

const avatar = await createAvatar({ container, avatar: "as-f-1" });
```

To browse the catalog, call `listAvatars` with an optional gender and region:

```ts
import { listAvatars } from "live-avatar-sdk";

const women = listAvatars({ gender: "female" });                // "female" or "male"
const europe = listAvatars({ region: "eu" });                   // af, as, eu, na, oc or sa
const asianMen = listAvatars({ gender: "male", region: "as" });

asianMen.map((a) => `${a.id}: ${a.name}`); // "as-m-1: Asia Male 1", ...
```

Each entry has `id`, `name`, `gender`, `region`, `regionName` and `variant`. The catalog currently covers Africa, Asia, Europe and South America; `na` and `oc` return an empty list. An unknown id rejects with `INVALID_INPUT`; any string that is not an id still loads as a manifest URL. `getAvatarInfo(id)` returns one entry or `undefined`.

By default the files load from the jsDelivr CDN. To host them yourself, install the `live-avatar-avatars` package, copy its `realistic/` folder into your static files and point `avatarBase` at the folder that holds it:

```
public/
  avatars/
    realistic/
      as-f-1/
        avatar.json
        avatar.webp
```

```ts
await createAvatar({ container, avatar: "as-f-1", avatarBase: "/avatars" });
```

An empty `avatarBase` (or one that is only spaces) rejects with `INVALID_INPUT` when a built-in id is loaded, from `createAvatar`, `loadAvatar` and the React prop alike; leave it out to use the CDN. The element differs: an empty `avatar-base` attribute counts as absent and falls back to the CDN.

The SDK fetches the manifest and then the image next to it, so serve both from the same place. If they live on another origin, that host must send CORS headers.

## Show an avatar

### Vanilla JavaScript

```ts
import { createAvatar } from "live-avatar-sdk";

const avatar = await createAvatar({
  container: document.getElementById("stage")!,
  avatar: "as-f-1",
  size: 384,
});
```

The SDK adds a canvas inside `container`. `size` is in CSS pixels; without it the avatar takes the container's width, or 512 if that is 0. Call `avatar.destroy()` when you remove it from the page.

### Custom element

```html
<script type="module">
  import "live-avatar-sdk/element";
</script>

<live-avatar src="as-f-1" size="384"></live-avatar>
```

Importing the module registers the tag. `src` is an avatar id or a manifest URL; `avatar-base` sets a self-hosted folder (see "Choose an avatar"). The element exposes the same audio and viseme methods as the JavaScript API, and `el.avatar` holds the underlying runtime once it is ready.

### React

```tsx
import { useRef } from "react";
import { LiveAvatar } from "live-avatar-sdk/react";

export function Coach() {
  const audioRef = useRef<HTMLAudioElement>(null);
  return (
    <>
      <LiveAvatar avatar="as-f-1" audio={audioRef} size={384} />
      <audio ref={audioRef} src="/speech/hello.mp3" controls />
    </>
  );
}
```

The React entry is marked `"use client"`, so it works inside a Server Component tree. For a custom layout, `useLiveAvatar(ref, options)` returns `{ avatar, error, reportError }` and lets you call the runtime methods yourself.

## Make it talk

The mouth follows whatever audio you attach. The avatar never produces sound; it listens to sound you already play.

### An audio element

```ts
const audio = document.querySelector("audio")!;
avatar.attachAudio(audio);
audio.play();
```

The element keeps playing through the speakers as before. This is the simplest path for TTS files or URLs.

With the element:

```js
const el = document.querySelector("live-avatar");
el.attachAudio(document.querySelector("audio"));
```

You can call this before the element is ready; it is applied as soon as the avatar exists. In React, pass a ref to the `audio` prop as shown above.

### A stream (WebRTC, realtime voice)

```ts
avatar.attachAudio(remoteStream); // a MediaStream
```

A stream is only analysed. Play it yourself as you normally would, for example through an `<audio>` element with `srcObject = remoteStream`. In React, pass the stream to `audio` directly.

### A Web Audio node

If your audio already runs through the Web Audio API, attach a node. It must belong to the same `AudioContext` as the avatar, so pass yours in:

```ts
const avatar = await createAvatar({ container, avatar: url, audioContext: myContext });
avatar.attachAudio(myGainNode);
```

### The microphone

The microphone does not move the mouth. It tells the avatar that the user is speaking, so it switches to its listening state: it leans in slightly and nods now and then.

```ts
const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
avatar.attachMicrophone(mic);
```

The stream is only measured, never played. In React, use the `mic` prop. Listen to `statechange` to follow `idle`, `listening` and `talking`, or force one with `avatar.setState("listening")` and return to automatic with `avatar.setState("auto")`.

## Sharpen lip shapes with visemes

Audio alone gives a convincing mouth, but it cannot tell a closed "m" from an open vowel of the same loudness. If your TTS returns timing data, turn it into a viseme timeline:

```ts
import { fromAzureVisemes, fromElevenLabsAlignment, fromPhonemes } from "live-avatar-sdk/visemes";

// Azure Speech: collect viseme events ({ visemeId, audioOffset }) while synthesizing
avatar.setVisemes(fromAzureVisemes(azureEvents));

// ElevenLabs: the alignment object from a with-timestamps response
avatar.setVisemes(fromElevenLabsAlignment(response.alignment));

// Any vendor that gives phonemes with start times in seconds
avatar.setVisemes(fromPhonemes(phonemes, "arpabet")); // or "ipa"
```

You can also write a timeline by hand: an array of `{ t, viseme, weight? }`, with `t` in seconds and `viseme` one of `sil PP FF TH DD kk CH SS nn RR aa E ih oh ou`.

Loudness still drives how far the jaw opens; the timeline sets the shape and closes the lips on b, m and p. When the timeline ends, the mouth eases back to audio-only shapes.

### Keeping time

The timeline needs a clock that matches the audio:

- With an attached audio element, the SDK reads its `currentTime`. Nothing to do.
- Otherwise, pass a clock: `avatar.setVisemes(timeline, () => secondsIntoUtterance())`.
- With neither, time counts from the `setVisemes` call, so call it when playback starts.

### Streaming

For TTS that delivers audio and timing in chunks, append as you go:

```ts
avatar.setVisemes([], clock);         // start a new utterance
avatar.pushVisemes(fromElevenLabsAlignment(chunk.alignment));
avatar.clearVisemes();                // when the utterance is done
```

Each chunk's times must be on the same clock as the first. On the element, call `pushVisemes` only after `ready`. In React, pass the timeline to the `visemes` prop (and `clock` if needed); setting it to `null` clears it.

`setVisemes` and `pushVisemes` treat input as untrusted: invalid events are dropped rather than throwing. The Azure and ElevenLabs adapters do throw `INVALID_INPUT` on malformed input (an unknown viseme id, or alignment arrays of different lengths), so call them inside your error handling.

## Swap avatars

```ts
await avatar.swapAvatar("as-m-1", { crossfadeMs: 400 });
```

The new face fades in over the old one (300 ms by default). Audio, visemes and motion carry on. If calls overlap, the last one wins and earlier ones resolve without effect.

On the element, set a new `src`. In React, pass a new `avatar` prop; the component swaps instead of remounting. Changing `renderer`, `size` or `avatarBase` recreates the avatar instead. A swap uses the `avatarBase` you gave when creating.

## Handle errors

Failures are `AvatarError`s with a `code`. Creation errors reject the promise; problems after that arrive as `error` events.

```ts
import { AvatarError } from "live-avatar-sdk";

try {
  const avatar = await createAvatar({ container, avatar: url });
  avatar.on("error", (e) => report(e.code, e.message));
} catch (e) {
  if (e instanceof AvatarError && e.code === "IMAGE_LOAD_FAILED") showRetry();
  else throw e;
}
```

| Code | Usually means |
| --- | --- |
| `INVALID_MANIFEST` | The manifest URL failed, is not JSON, or does not match the format; or the image size differs from `size`. |
| `UNSUPPORTED_VERSION` | The manifest is from a newer format version. |
| `IMAGE_LOAD_FAILED` | The image could not be fetched or decoded. |
| `NO_RENDERER` | The browser could not give the avatar any canvas to draw on. |
| `INVALID_INPUT` | A bad option, behavior value or audio source; an avatar id that is not in the catalog; an empty `avatarBase` with a built-in id; a bad `listAvatars` filter. |
| `FRAME_FAILED` | Drawing failed. That avatar pauses; others keep going. A successful `swapAvatar` resumes it. |
| `CREATE_FAILED` | React only (`<LiveAvatar>` and `useLiveAvatar`): creating or swapping the avatar failed with an error that was not an `AvatarError`. The original error is the `cause`. |
| `DETECTION_FAILED` | Not raised in v1. It belongs to photo-based avatar creation, which is not published yet. |

On the element, listen for the `error` DOM event and read `event.detail`. In React, use `onError`; errors never crash the component tree.

## Choose a renderer

Leave `renderer` at `"auto"` unless you have a reason not to.

- `"auto"` uses WebGL2 and falls back to Canvas 2D when WebGL2 is missing, fails to start, or loses its context and does not get it back. It also uses Canvas 2D for the ninth and later avatars on a page, because browsers allow only a limited number of live WebGL contexts.
- `"webgl"` uses WebGL2 even past that limit, but still falls back if WebGL2 cannot run.
- `"canvas2d"` always uses Canvas 2D. It runs everywhere but costs more CPU.

`avatar.renderer` tells you what is in use, and the `rendererfallback` event tells you when and why it changed. Output resolution is capped at 768 device pixels either way, so very large `size` values are upscaled.

## Tune motion

Pass `behavior` to adjust the idle and conversational motion:

```ts
createAvatar({
  container,
  avatar: url,
  behavior: { nodStrength: 0.5, gaze: false, seed: 42 },
});
```

`blink`, `gaze` and `idleMotion` turn those motions off. `nodStrength` scales nods (0 to 2). `seed` makes the motion repeat exactly, which helps with screenshots and tests. `audio` tunes how loudness maps to mouth opening; its fields are the `AudioTuning` type, explained under "FFT features" in [architecture.md](architecture.md#fft-features). Invalid `nodStrength` or `audio` values reject with `INVALID_INPUT`.

## Common problems

**The mouth does not move.**
Browsers start audio suspended until the user interacts with the page. The SDK resumes its audio on the first click or key press, so start playback from a user action. Also check that the audio is same-origin or served with CORS (and `crossorigin="anonymous"` on the element); otherwise the browser hides the samples from analysis and the mouth sees silence.

**`INVALID_INPUT`: media element is already connected to another AudioContext.**
A media element can feed only one `AudioContext`. If your code already wraps the element in its own context, pass that context as `audioContext`, or attach a node from it instead of the element.

**Hair or the backdrop stays still while the face moves.**
The portrait keeps an opaque backdrop, so only an oval around the face follows the head. A hand-built bundle whose bitmap came from a cross-origin image without CORS behaves the same way, because the SDK cannot read its pixels. Serve the files with CORS headers.

**An avatar id fails with `INVALID_INPUT`.**
The id is not in the catalog. Check it against `listAvatars()`; ids look like `as-f-1`, and `na` and `oc` have no avatars yet.

**Built-in avatars do not load.**
The default CDN may be blocked. Self-host the files and pass `avatarBase` (see "Choose an avatar").

**The avatar stops animating.**
Expected when it is scrolled out of view or the tab is hidden; it resumes on its own. If it stopped after an `error` event with `FRAME_FAILED`, swap the avatar to resume.

**Some avatars render with Canvas 2D.**
More than eight WebGL avatars are live on the page, or WebGL2 is unavailable. Destroy avatars you no longer show; each `destroy()` frees a slot.

**`INVALID_MANIFEST` about the image size.**
The image's pixel size must equal the manifest's `size`. Use the image that came with the manifest instead of resizing it by hand.

**Viseme timing drifts from the voice.**
The timeline and the audio are on different clocks. Pass a clock that returns the playback position of the audio you attached, or attach the audio element so the SDK can use its `currentTime`.
