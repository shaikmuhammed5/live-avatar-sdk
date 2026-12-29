# Architecture

This document explains how `live-avatar-sdk` turns one portrait and an audio signal into a live talking face. It is written for contributors. For usage, see [guide.md](guide.md); for the full option tables, see [packages/sdk/README.md](../packages/sdk/README.md).

Everything runs in the browser. There is no server, no video stream and no per-frame network traffic. A face is a single image plus 478 landmark points; the SDK warps that image every frame from parameters derived from the audio.

## Package layout

The repository is a pnpm workspace with two published packages and one private app.

| Package | npm name | What it holds |
| --- | --- | --- |
| `packages/sdk` | `live-avatar-sdk` | The runtime player, the avatar catalog, viseme helpers, the custom element and the React wrapper. The photo-to-avatar pipeline lives here too but is not published in v1. |
| `packages/avatars` | `live-avatar-avatars` | The built-in avatar pack: ready-made bundles in `realistic/<id>/` and an index in `catalog.json`. |
| `apps/studio` | `live-avatar-studio` (private, not published) | Live Avatar Studio, a Vite dev app that browses the catalog, previews an avatar and copies its code. It uses the SDK through its public entry. |

The SDK ships four entry points, built by Vite in library mode (`packages/sdk/vite.config.ts`):

| Import | Source | Notes |
| --- | --- | --- |
| `live-avatar-sdk` | `src/index.ts` | `createAvatar`, `loadAvatar`, `parseManifest`, the catalog (`listAvatars`, `getAvatarInfo`, `isAvatarId`, `avatarManifestUrl`, `REGION_NAMES`, `DEFAULT_AVATAR_BASE`), `AvatarError`, `DEFAULT_BEHAVIOR`, types. |
| `live-avatar-sdk/visemes` | `src/visemes/index.ts` | Timeline helpers, `VISEME_TARGETS`, Azure, ElevenLabs and phoneme adapters. |
| `live-avatar-sdk/element` | `src/element/index.ts` | `<live-avatar>`; registers itself on import (the only side-effectful module). |
| `live-avatar-sdk/react` | `src/react/index.tsx` | `<LiveAvatar>` and `useLiveAvatar`; the built file starts with `"use client"`. |

Source folders under `packages/sdk/src`:

```
core/      manifest parsing, landmark codec, AvatarError
catalog/   built-in avatar ids, lookup and CDN base
create/    photo-to-avatar pipeline and its pixel worker (kept in the repo, not published in v1)
face/      topology, rig, weights, head region, deformation
audio/     shared AudioContext, analyser tap, FFT features, mouth shaping
visemes/   viseme types, targets, timeline sampling, FFT/viseme mixing, adapters
motion/    blink, gaze, springs, conversation state, seeded PRNG
render/    WebGL2 and Canvas 2D renderers, mouth interior, eye overlays
runtime/   createAvatar, frame scheduler, renderer selection, events
element/   <live-avatar>
react/     <LiveAvatar>, useLiveAvatar
testing/   fixture landmarks, procedural textures and portraits
```

Data is treated as immutable: per-frame state objects are frozen and replaced, not edited. The exceptions are preallocated scratch buffers in the hot path (vertex arrays, analyser buffers), which are reused to keep frames allocation-free.

## The avatar bundle

An avatar is a JSON manifest plus one image. `src/core/bundle.ts` defines the format.

```json
{
  "format": "live-avatar",
  "version": 1,
  "name": "Maya",
  "image": "avatar.webp",
  "size": 640,
  "style": "photo",
  "landmarks": "<base64>",
  "colors": { "lip": "#b5655e", "eye": "#e9e4df" },
  "teethVisible": false,
  "createdWith": "live-avatar-sdk"
}
```

- `image` is resolved against the manifest URL, so a relative path works for a folder on any static host. It can also be a `data:` URL, which makes a single-file bundle.
- `size` is the side of the square image in pixels. The parser accepts any positive integer up to 2048, and the decoded image must match it exactly. The pack builder always writes 640.
- `style` is `"photo"`. The field exists so a later format can add other styles.
- `colors.lip` and `colors.eye` are `#rrggbb`. The renderer uses them to tint the mouth cavity and the teeth.
- `teethVisible` is true when the source photo already shows teeth. The renderer then skips its drawn teeth.

`parseManifest` checks every field and returns a frozen object. A wrong `format`, a bad field or bad landmarks give `INVALID_MANIFEST`; a version other than 1 gives `UNSUPPORTED_VERSION`. `loadAvatar` fetches the manifest and the image with `fetch` (overridable), decodes the image with `createImageBitmap(..., { premultiplyAlpha: "none" })`, and returns `{ manifest, landmarks, image }`.

### Landmark encoding

The `landmarks` string holds all 478 MediaPipe FaceLandmarker points: the 468-point face mesh plus 10 iris points (indexes 468 to 477). Each point is `[x, y]` normalised to the image, so there are 956 values. `src/core/landmarks-codec.ts` encodes them as:

```
value in [-0.25, 1.25]  ->  round((v + 0.25) / 1.5 * 65535)  ->  Uint16 little-endian  ->  base64
```

That is 1912 bytes, about 2.5 KB as base64. The extended range lets points sit slightly outside the image (a chin cut off by the crop, for example). The quantisation step is about 0.00002 of the image width, well under a pixel at 640.

## Catalog

`src/catalog/` maps a built-in avatar id to its manifest URL. It has no network code; `core/bundle.ts` does the fetching.

- **Data.** `src/catalog/data.ts` is generated, not edited. `pnpm --filter live-avatar-sdk gen:catalog` (`scripts/gen-catalog.mjs`) reads `packages/avatars/catalog.json` and `package.json` and writes `PACK_NAME`, `PACK_VERSION` and the list of ids. Run it whenever the pack's catalog or version changes; a test fails if the two drift apart.
- **Ids.** An id is `{code}-{f|m}-{n}` and must match that pattern. `listAvatars` derives each entry (`gender`, `region`, `regionName`, `variant` and the display name such as "Asia Female 1") from the id, so the data file holds ids only. Filters are validated and an unknown gender or region throws `INVALID_INPUT`.
- **Resolution.** `loadAvatar` checks every string source with `isAvatarId`. A string that is not shaped like an id is a manifest URL and passes through unchanged. An id-shaped string that is not in the catalog throws `INVALID_INPUT`. Otherwise `avatarManifestUrl(id, base)` returns `<base>/realistic/<id>/avatar.json`. `createAvatar` forwards `avatarBase` to `loadAvatar` and keeps it for `swapAvatar`.
- **CDN base.** `DEFAULT_AVATAR_BASE` is `https://cdn.jsdelivr.net/npm/<PACK_NAME>@<PACK_VERSION>/`, so each SDK build is pinned to the pack version it was generated from. `avatarBase` (React prop `avatarBase`, element attribute `avatar-base`) replaces it for self-hosting; an empty attribute means the default.

## The create pipeline

> Kept in the repo, not published in v1. There is no `live-avatar-sdk/create` entry; `createAvatarFromPhoto` is source-only and is used by the playground and by the pack builder. The rest of this section describes it for contributors.

The entry function in the `create` source folder runs these steps and reports each through `onProgress`:

```
decode -> detect -> check -> crop (+ seam refine) -> background -> encode
```

1. **Decode** (`input.ts`). Accepts JPEG, PNG and WebP up to 15 MB. `createImageBitmap` honours EXIF orientation. Images longer than 2048 px on a side are decoded again at that limit.
2. **Detect** (`detect.ts`). Loads `@mediapipe/tasks-vision` with a dynamic import, creates a FaceLandmarker in image mode with up to two faces (two, so the next step can reject group photos), and caches it per `wasmBase`/`modelUrl` pair. The defaults point at the public MediaPipe CDN.
3. **Check** (`quality.ts`). The quality gate. `noFace` and `multipleFaces` are returned alone; otherwise every failing check is returned so the user can fix all of them at once.

   | Code | Rule |
   | --- | --- |
   | `tooSmall` | Iris centres closer than 36 px |
   | `turned` | Ratio of the two eye-corner-to-face-edge distances below 0.58 |
   | `tilted` | Iris line more than 14 degrees from horizontal |
   | `mouthOpen` | Inner lip gap over 0.16 of the mouth width |
   | `cutOff` | Any face oval point outside the photo |

4. **Crop** (`crop.ts`). One uniform scale and offset maps the photo into a 640x640 square. The scale averages two targets: inter-iris distance 0.148 of the crop and eye-to-mouth distance 0.146. The midpoint between eyes and mouth lands at (0.5, 0.522). Landmarks are remapped with the same transform. `tight` is set when the photo stops more than 20% short of a crop edge, so part of the square is empty.
5. **Mouth seam refine** (`mouth-seam.ts`). In each inner-lip column it looks for a strong dark line near the seam, fits a quadratic through the hits and, if the contrast is high and the mean shift is at least 1 px, moves the inner-lip points onto it (capped at 0.1 mouth widths). Nearby landmarks follow with a smooth falloff. This snaps the seam onto a drawn mouth line; on ordinary photos the contrast test fails and the landmarks are left untouched.
6. **Background** (`background.ts`). Skipped with `removeBackground: false`. A colour plane (each RGB channel linear in x and y) is fitted to the top band and the upper side bands. If the mean residual is above 9 the backdrop is not plain and the step does nothing (`backgroundRemoved: false`). Otherwise a flood fill from the border removes pixels within 20 of the plane, but never enters a protected mask: the face oval dilated by half a face width, plus a neck column below the chin. The cut edge is feathered with a 3x3 average. This step runs in a module Worker (`pixel-worker.ts`, driven by `run-pixels.ts`) where `Worker` and `OffscreenCanvas` exist, and inline otherwise or if the worker fails to start.
7. **Encode** (`colors.ts`, `export.ts`). Samples the lip colour (per-channel median of points across the lower lip) and the eye-white colour (brightest low-saturation sample along each eye), detects visible teeth, encodes the landmarks, and encodes the image as WebP at quality 0.92, or PNG where WebP encoding is not supported.

The result is either `{ ok: true, bundle, manifest, image, preview, tight, backgroundRemoved }` or `{ ok: false, reasons }`. `exportZip(manifest, image)` packs `avatar.json` and the image with fflate; `exportSingleFile(manifest, image)` returns a manifest with the image inlined as a data URL.

The built-in pack is produced by the same code: `packages/avatars/scripts/build-pack.mjs` serves a small page (`scripts/build-page`, which imports the pipeline from source), feeds each source portrait to it in headless Chromium, and writes `realistic/<id>/` plus `catalog.json`. It replaces the existing pack only if no more than 6 portraits fail.

Avatar ids follow `{code}-{f|m}-{n}`, for example `as-f-1`. The code is a continent: `af` Africa, `as` Asia, `eu` Europe, `na` North America, `oc` Oceania, `sa` South America. Source portraits live in `packages/avatars/source/realistic/{id}.png`; `scripts/naming.mjs` parses ids and builds the display names (for example "Asia Female 1").

## The face rig

`buildRig(landmarks, size, head)` in `src/face/rig.ts` turns the landmarks into a mesh that covers the whole canvas. It is built once per avatar.

### Vertices

```
index      count  what
0..477      478   landmarks (face mesh + iris points)
478..486      9   duplicates of the lower inner-lip points (the lip seam)
487..534     48   head ring: the head contour
535..582     48   outer ring: 0.12 face widths outside the head ring
583..630     48   canvas border: where each ring ray leaves the canvas
631..634      4   canvas corners
                  total 635
```

### Triangles

- **Face.** The canonical MediaPipe face triangulation (`topology-data.ts`, generated by `scripts/gen-topology.mjs` from MediaPipe's Apache-2.0 canonical face model). Triangles inside each eye opening are split at the iris points, so the iris points are mesh vertices and can move with the lid.
- **Lip seam.** The canonical mesh joins the upper and lower inner lip. To let the mouth open, the nine non-corner lower inner-lip points get duplicate vertices, and every face triangle that touches them and lies below the inner-lip line is rewired to the duplicates. The mouth corners stay shared.
- **Face to head.** A zip of triangles joins the face oval to the head ring.
- **Wedges.** Between each pair of ring rays: a quad from the head ring to the outer ring (the stretch band), then triangles from the outer ring to the border, fanned through a canvas corner when one falls in the wedge. Wedges come first in the index buffer so the head paints over a folded band.

### Head region

`headRegion` in `face/head-region.ts` places the head ring. It casts 48 rays from the face oval centroid.

- On a **cut-out image** (at least 1% of pixels transparent, read in `runtime/bundle-rig.ts`), each ray takes the outermost foreground pixel, padded by 2 px. The search is bounded: no lower than 0.15 face heights below the chin, within 0.9 face widths of the centre above the chin and 0.35 below it (the neck).
- On an **opaque image**, or when the pixels cannot be read (no `OffscreenCanvas`, or a cross-origin bitmap), it uses an egg-shaped fallback: 1.35 face widths wide, reaching up to 1.7 face heights above the chin, cut at the same line.

The contour is smoothed (median of 3, then a [1, 2, 1] average) and always stays outside the face oval and inside the canvas.

### Weights

`computeWeights` in `face/weights.ts` gives every vertex a value per channel:

| Channel | Drives |
| --- | --- |
| `jaw` | Lower lip drop; 1 at the lower lip centre down to its outer edge, easing to 0.12 at the chin, small at the corners. |
| `lipLift` | Upper lip rise when the jaw opens. |
| `wide` | Corner slide for spread (about 13% wider at most on a viseme) and for the slight pull-in on opening; 0 on the face outline. |
| `round` | Pull toward the mouth centre for rounded vowels; 0 on the face outline. |
| `smile` | Corner lift and push. Built, but the behavior layer currently always sends 0. |
| `lidUpperR`, `lidUpperL` | Upper lid travel onto the lower lid line. Settled in several passes so no lid triangle folds. |
| `brow` | Brow lift. |
| `head` | 1 for the face and head ring, 0 for the outer ring and beyond. |

Expression channels fade to half on the head ring and to 0 beyond it, independently of the head weight. There are no lower-lid or gaze channels: a blink moves only the upper lid, and gaze is drawn by the eye overlay pass.

### Deformation

`deformRig(rig, params, out)` in `face/deform.ts` writes displaced vertex positions for one frame. The input is `FaceParams`:

```ts
jawOpen, mouthWide, mouthRound, lipPress, tongueUp, smile,
lidCloseR, lidCloseL, gazeX, gazeY, brow, headTilt, headNod, headLean
```

Displacements are scaled by the avatar's own mouth width, lid travel and iris distance, so one parameter set looks the same on any face. At `jawOpen` 1 the lower lip centre drops 0.28 mouth widths and the upper lip rises a quarter of that. The chin and the face outline stay almost still, and no mouth channel reaches the nose, so the face keeps its length and width while speaking (`face/steady-face.test.ts` checks this on every built-in avatar); the lower teeth follow the jaw bone at 0.75 of the lip drop. `lipPress` closes the gap between each upper inner-lip point and its lower duplicate. Last, the head pose is applied about a pivot 0.35 face heights below the chin: rotation by `headTilt`, a vertical squash by `cos(headNod)`, and a scale of up to 3% for `headLean`. Only vertices with head weight move, so the band between the head ring and the outer ring stretches and the background stays still.

## The audio path

```
HTMLMediaElement --MediaElementSource--+--> AudioContext.destination
MediaStream ------MediaStreamSource----+
AudioNode -----------------------------+--> AnalyserNode (fft 1024, smoothing 0.4)
                                                 |
                                       computeFeatures   { open, width, round, energy }
                                                 |
                                       shapeMouth        jaw and lip-shape follow
                                                 |
                 viseme timeline --->  mixMouth          MouthParams
                                                 |
                                       stepBehavior      FaceParams
```

`audio/context.ts` keeps one `AudioContext` per page (or uses the one passed as `audioContext`) and resumes it on the first `pointerdown` or `keydown` if it starts suspended. `audio/tap.ts` connects the source to an analyser. A media element is routed on to the destination so it keeps playing; a stream or node is only analysed. Each element gets one `MediaElementAudioSourceNode` per context, cached, so re-attaching is safe. The microphone goes to a separate analyser (fft 256) that only measures RMS.

### FFT features

`computeFeatures` in `audio/features.ts` runs once per frame:

- RMS of the time-domain buffer.
- A decaying peak: `peak = max(rms, peakDecay * previous peak, peakFloor)`.
- Gated, normalised level: `(rms - gate * peak) / (range * peak)`, clamped to 0..1, then raised to `curve`.
- `open` follows that target with separate `attack` and `release` gains.
- Spectral shape from three bands: low 150-1200 Hz gives `round`, mid 1200-4300 Hz plus high 4300-10000 Hz gives `width`.

The seven constants (`attack`, `release`, `gate`, `range`, `curve`, `peakDecay`, `peakFloor`) are `AudioTuning`, overridable through `behavior.audio`.

### Shaping

`shapeMouth` in `audio/shape.ts` turns raw features into jaw motion that reads as speech. The jaw target is `0.6 * open^1.5`, boosted up to 30% on stressed syllables (a fast follower rising above a slow one). A small opening is held for 320 ms after voicing so short gaps do not snap shut. The jaw rises with a 45 ms time constant and falls with 110 ms. Width and roundness become a single spread-or-pucker value, gated by how open the jaw is, and are then split into `mouthWide` or `mouthRound`. All followers are frame-rate independent.

### Visemes

The internal set has 15 visemes: `sil PP FF TH DD kk CH SS nn RR aa E ih oh ou`. Each has a target `{ mouthWide, mouthRound, lipPress, jawOpenMax, tongueUp }` in `visemes/targets.ts`. A timeline is a sorted list of `{ t, viseme, weight? }` in seconds.

- `normalizeTimeline` treats input as untrusted: non-arrays become empty, invalid events are dropped, the rest are sorted and frozen. `appendTimeline` backs `pushVisemes`.
- `sampleTimeline` finds the current event by binary search and crossfades from the previous target over 60 ms. A `weight` below 1 blends the target toward `sil`. The timeline is inactive before its first event and from 0.25 s after its last.
- The clock is the function passed to `setVisemes`, else the attached media element's `currentTime`, else seconds since `setVisemes` or the first `pushVisemes`.

Adapters in `visemes/adapters/` produce timelines and merge consecutive duplicates:

| Adapter | Input |
| --- | --- |
| `fromAzureVisemes(events)` | Azure Speech viseme events `{ visemeId, audioOffset }`; ids 0-21, offsets in 100 ns ticks. An out-of-range id throws `INVALID_INPUT`. |
| `fromElevenLabsAlignment(a)` | ElevenLabs character alignment (`characters`, `character_start_times_seconds`), mapped by English letter and digraph rules. |
| `fromPhonemes(list, alphabet)` | `{ phoneme, start }` items in ARPAbet (stress digits ignored) or IPA (length and stress marks ignored). |

### Mixing

`mixMouth` in `visemes/mix.ts` blends audio and visemes with a mode value that eases between 0 and 1 over 0.12 s as the timeline becomes active or inactive. Loudness always drives the jaw; the viseme only caps it with `jawOpenMax` and sets the shape:

```
jawOpen    = lerp(fft.open,  min(fft.open, target.jawOpenMax), mode)
mouthWide  = lerp(fft.width, target.mouthWide,  mode)
mouthRound = lerp(fft.round, target.mouthRound, mode)
lipPress   = target.lipPress * mode      tongueUp = target.tongueUp * mode
```

`PP` has `jawOpenMax` 0 and `lipPress` 1, so b, m and p close the lips however loud the audio is. With no timeline, or when it runs out, the mouth eases back to audio-only shapes.

## Behavior

`motion/behavior.ts` combines the mouth with idle and conversational motion into `FaceParams`. All randomness comes from a seeded PRNG (`motion/prng.ts`) indexed by draw count, so a fixed `behavior.seed` gives the same motion every run. Without a seed each instance gets a different one.

- **Conversation state** (`state.ts`): `talking` while speech `open` has exceeded 0.08 in the last 800 ms, else `listening` while microphone RMS has exceeded 0.012 in the last 1600 ms, else `idle`. `setState` can force a state.
- **Blink** (`blink.ts`): closures last 150-240 ms (lid closes in the first 40%), 15% are doubled 0.1 s apart. The interval is 1.8-4.6 s while talking and 2.5-6 s otherwise.
- **Gaze** (`gaze.ts`): micro-saccades of up to 0.15 every 0.5-2.4 s. One in five is an aversion of 0.6-0.9 in a random direction, held 0.45-1.2 s; 35% of aversions trigger a blink.
- **Head** (`spring.ts` plus `behavior.ts`): second-order springs. Tilt (0.45 Hz, damping 1) picks a new target within 3 degrees every 2.5-5 s, clamped to 4. Nod (2.1 Hz, damping 0.55) is kicked on a speech onset (open above 0.35 after at least 150 ms below 0.1) and, while listening, as a backchannel every 1.5-3.5 s; `nodStrength` (clamped to 0..2) scales the kick and each nod briefly lifts the brows. Lean (0.35 Hz, damping 1) eases toward 0 when idle, 0.3 when talking and 0.6 when listening.

`blink`, `gaze` and `idleMotion` switch these off; `idleMotion` covers tilt and lean.

## Renderers

Both renderers implement `Renderer` in `render/types.ts`: `init(canvas, bundle, rig)`, `draw(frame)`, `resize(px)`, `destroy()`, `onLost(cb)` and `onRestored(cb)`. They receive the same frame:

```ts
{ vertices, mouth: MouthInterior, eyes: [EyeOverlay, EyeOverlay], opacity, head }
```

`render/mouth.ts` builds the mouth interior from the deformed inner-lip loop: a dark cavity tinted from the lip hue, a tongue, lower and upper teeth (left out when `teethVisible`), a lip shadow and a soft rim. It is visible once `jawOpen` exceeds 0.004; below a 3% lip gap it is a dark slit only. Teeth take the sampled eye-white pushed to a warm ivory. `render/eyes.ts` builds each eye overlay: the deformed eye opening refilled from a copy of the texture shifted by the gaze (0.12 eye widths at gaze 1) and carried by a similarity transform from the eye corners.

Draw order is the same in both: face mesh, eye overlays, mouth layers, then opacity (used for crossfades). The backing store is `size * devicePixelRatio`, capped at 768 px.

### WebGL2 (default)

`render/webgl2.ts` and `webgl2-resources.ts`. The context is created with premultiplied alpha and a stencil buffer; without a stencil, init fails with `NO_RENDERER`. The portrait is uploaded premultiplied through a 2D surface copy. Each frame:

1. Draw the rest portrait as a full-canvas quad (a backstop for any pixel a folded band misses), then the mesh from a static index buffer and a dynamic vertex buffer.
2. Fill each eye loop into the stencil (even-odd, so non-convex loops work) and draw the shifted texture inside it.
3. Fill the mouth loop into the stencil and draw the cavity, tongue, teeth and shadow as soft ellipse layers in one shape shader. The rim is a triangle strip with its own stencil pass so overlaps blend once.
4. Scale all channels by the opacity.

### Canvas 2D (fallback and opt-in)

`render/canvas2d*.ts`. Warping every triangle every frame is too slow on the CPU, so the renderer does as little as it can:

- A **motion plan** (`canvas2d-motion.ts`), built once, sorts triangles into face triangles (all vertices with head weight 1), the stretch band, and background, and pairs edge-adjacent triangles into quads.
- A **base layer** (`canvas2d-cache.ts`) is the rest portrait with the moving region erased, cached per size.
- Each frame (`canvas2d-mesh.ts`) draws the base, the stretch band, the whole face as one layer under the head affine, then only the triangles whose vertices sit more than 0.2 px from what lies beneath. Each piece is filled from an image pattern under its own affine transform, pushed out 0.8 px along its edges to hide seams.

Eyes and mouth are drawn with clip paths and cached gradients.

### Selection and fallback

`runtime/select.ts` picks the renderer:

- `"canvas2d"` always uses Canvas 2D.
- `"webgl"` uses WebGL2 whenever it is available.
- `"auto"` (the default) uses WebGL2 unless 8 WebGL avatars are already live on the page. Browsers cap live WebGL contexts at around 16, so 8 is a soft limit that leaves room for the host page. `destroy()` frees a slot.

If WebGL2 init throws, the layer is mounted on Canvas 2D instead and `rendererfallback` fires with `{ reason: "init-failed", error }`.

Context loss is handled in `runtime/layer.ts`. On `webglcontextlost` the renderer drops its GPU resources and the runtime waits 500 ms. If the context is restored and the renderer rebuilds its resources, nothing else happens. Otherwise the layer is rebuilt on Canvas 2D in a new canvas and `rendererfallback` fires with `{ reason: "context-lost" }`.

## Runtime

`createAvatar` in `runtime/avatar.ts` validates options (`INVALID_INPUT`), resolves the bundle (avatar id, URL, manifest object or bundle; a hand-built bundle is checked too), builds the rig, mounts a renderer inside a wrapper `div` in the container, and starts audio. `size` is in CSS px and defaults to the container's width, or 512.

One `requestAnimationFrame` loop serves every avatar on the page (`runtime/scheduler.ts`); `dt` is clamped to 0..0.1 s. Per frame each avatar runs:

```
tap.read -> sampleTimeline -> shapeMouth -> mixMouth -> stepBehavior -> deformRig -> renderer.draw
```

An avatar skips frames while its wrapper is outside the viewport (IntersectionObserver) or the tab is hidden.

`swapAvatar(next, { crossfadeMs })` loads the new bundle, mounts a second layer above the first and fades it in over `crossfadeMs` (default 300). The newest call wins: an older pending swap resolves without effect. `destroy()` stops the loop subscription, detaches audio nodes (the shared `AudioContext` stays open), releases renderers and removes the wrapper.

### Events

`on(event, fn)` returns an unsubscribe function. Listener errors are rethrown asynchronously so one bad listener cannot break the frame.

| Event | Detail |
| --- | --- |
| `ready` | none; fires once after creation, and also for listeners added later |
| `error` | `AvatarError` |
| `rendererfallback` | `{ reason: "context-lost" }` or `{ reason: "init-failed", error }` |
| `statechange` | `"idle"`, `"listening"` or `"talking"` |

### Errors

Every failure the SDK raises is an `AvatarError` with a `code` (`src/core/errors.ts`). Wrapped failures keep the original as `cause`.

| Code | Raised by |
| --- | --- |
| `INVALID_MANIFEST` | Manifest fetch, JSON or field errors; bad landmarks; image size not matching `size`. |
| `UNSUPPORTED_VERSION` | Manifest `version` other than 1. |
| `IMAGE_LOAD_FAILED` | Image fetch or decode failure. |
| `NO_RENDERER` | A renderer could not start. WebGL2 cases are caught and turned into a Canvas 2D fallback; a Canvas 2D failure rejects `createAvatar`. |
| `INVALID_INPUT` | Bad options, behavior values, audio sources, states, adapter input, an avatar id that is not in the catalog, or a bad `listAvatars` filter. |
| `DETECTION_FAILED` | MediaPipe failed to load or run (create pipeline only). |
| `FRAME_FAILED` | A frame or a swap threw. A frame failure pauses that avatar only, reports once, and clears on the next successful swap. |
| `CREATE_FAILED` | Any other create pipeline failure; also used by the React hook for a failed creation. |

## Wrappers

**`<live-avatar>`** (`src/element/live-avatar.ts`) renders into an open shadow root. It observes `src`, `renderer`, `size` and `avatar-base`: a new `src` swaps the face, a new `renderer`, `size` or `avatar-base` recreates the avatar. Audio, microphone and the last `setVisemes` call are remembered and replayed onto a recreated avatar. Runtime events are re-dispatched as non-bubbling `CustomEvent`s with the same `detail`. The module is safe to import during server rendering.

**React** (`src/react/`). `useLiveAvatar(ref, options)` creates the avatar in `ref.current` and returns `{ avatar, error, reportError }`. A changed `renderer`, `size` or `avatarBase` recreates it; a changed `avatar` (compared by identity) calls `swapAvatar`; `behavior` and `audioContext` are read once. `<LiveAvatar>` builds on the hook and adds `audio`, `mic`, `visemes`, `clock`, `onReady`, `onError` and `className`. Effects never throw: failures go to `onError`.

## Bundle size budget

`scripts/size-check.mjs` (`pnpm --filter live-avatar-sdk size`, after a build) walks the static import graph from `dist/index.js` and fails if:

- the gzip total exceeds 61440 bytes (60 KB),
- any file in that graph mentions `tasks-vision` or `fflate`,
- `dist` contains dev-only assets (`catalog.json`, images, audio or video),
- `"use client"` is missing from `react.js` or present in any other entry.

MediaPipe and fflate are not part of any published entry, so a page that plays avatars never downloads them.

## Testing

Vitest runs two projects (`packages/sdk/vitest.config.ts`):

- **node**: `src/**/*.test.ts(x)` and the playground script tests. Pure modules: codec round trips, manifest validation, quality gate geometry, crop math, background plane fit, mouth seam, colour sampling, features and shaping, springs, blink, gaze, state, timelines, mixing, adapters, rig topology, weights and deformation.
- **browser**: `src/**/*.browser.test.ts(x)` in headless Chromium through Playwright, with SwiftShader for WebGL. Files run one at a time because renderer timing tests assume a quiet CPU. Covers both renderers, alpha handling, context-loss recovery, the runtime, the element, React, bundle loading and the create pipeline.

`src/visual.browser.test.ts` renders a fixture avatar at fixed parameters with both renderers and compares against baseline screenshots in `src/__screenshots__` (pixelmatch, 1% of pixels may differ).

No test depends on real portraits. `src/testing/fixture.ts` projects the MediaPipe canonical face geometry into 478 landmarks and paints a procedural face texture to match; `src/testing/portrait.ts` paints procedural photos with chosen backdrops for the create pipeline.

```sh
pnpm test                                   # node project
pnpm --filter live-avatar-sdk test:browser  # browser project
pnpm test:all                               # both, with v8 coverage (80% line threshold)
pnpm --filter live-avatar-sdk typecheck
pnpm --filter live-avatar-sdk check:types-nodenext
```

`packages/avatars/pack.test.ts` checks the built-in avatar pack: every catalog entry parses with `parseManifest`, its image is 640x640, and at least 48 of the 54 source portraits made it into the pack.

The playground (`pnpm --filter live-avatar-sdk dev`) loads the built-in pack in place, switches renderers, plays audio with or without visemes, runs the create pipeline on a chosen photo, and records canvas clips for review.
