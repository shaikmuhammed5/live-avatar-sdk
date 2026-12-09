# Client-Side Live Avatar SDK - Design

Date: 2026-12-09
Status: approved by owner 2026-12-09 (name, license, domain deferred)
Background research: `client-side-avatar-research.md` (same folder root)

## 1. Intent

A web SDK that lets any developer add a live talking avatar to their own project, rendered entirely in the browser. A developer brings a portrait and a voice (any TTS, any realtime voice stream); the SDK animates the face: mouth driven by the audio, plus blinks, nods, gaze and listening reactions. No video streaming, no server rendering, no per-minute cost.

Why: streamed video avatars (HeyGen, Tavus, D-ID, Simli) are expensive per minute and add latency. The research showed a convincing talking portrait can run client-side from one image plus face landmarks. We package that capability so developers (Traineon included) can use it wherever they need a talking face.

Three deliverables, built in this order:

1. **SDK** - the runtime player plus the in-browser avatar creation pipeline.
2. **Studio** - a static web app where a developer turns a photo into an avatar bundle and exports it.
3. **Marketing site** - developer-facing landing page with a live demo, code snippets and docs.

## 2. Goals, non-goals, anti-goals

Goals (v1):
- Any developer can go from photo to talking avatar in their app in under 10 minutes.
- Works with any audio source: `<audio>` element, `MediaStream` (WebRTC, OpenAI Realtime, LiveKit), or a Web Audio node.
- Optional viseme input for sharper lip shapes (fixes b/m/p and th blur of FFT-only sync).
- Two renderers shipped: WebGL2 (default) and Canvas 2D (fallback and opt-in).
- Avatar creation runs in the browser; photos never leave the user's device.
- Usable from vanilla JS, React, and plain HTML/Astro.

Non-goals (v1):
- Hosted avatars, accounts, API keys, billing, CDN storage (studio exports files only; hosting is a later version).
- Mobile native (iOS/Android) or React Native.
- TTS or speech recognition. The SDK never produces audio.
- 3D heads, full-body avatars, hand gestures, emotion from text.
- Video export of a talking avatar.

Anti-goals (would make it a failure even if it works):
- Shipping any code or image copied from the reference app. All code is written from the research notes; the 54 reference portraits are never bundled or used as starter avatars.
- Tying lip-sync to one TTS vendor.
- Loading MediaPipe (multi-MB) for developers who only play avatars.
- Uploading user photos anywhere.

## 3. Constraints

- Web only, modern evergreen browsers. WebGL2 renderer targets the ~97% of browsers with WebGL2; Canvas 2D covers the rest.
- No backend in v1. Studio and site are static.
- TypeScript strict, functional style, immutable data (user convention).
- No em dashes in any deliverable (workspace convention).
- Files in `avatar-assets/` are untrusted third-party downloads: reference only, never imported or executed.

## 4. Approaches considered

### 4.1 Renderer

| Option | Trade-off | Decision |
|---|---|---|
| A. WebGL2 textured mesh | Portrait is a texture on the 468-point mesh; GPU moves vertices, one draw call per frame. 60 fps on mid-range phones, no seams, shader can draw mouth interior and shading so wide jaw opens look less flat. Harder to debug. | **Ship, default.** |
| B. Canvas 2D affine triangle warp (reference app's method) | Per-triangle clip + `setTransform` on CPU. Simple, runs everywhere, but heavy on phones and needs seam hacks (expand triangles ~0.8 px). | **Ship, fallback and opt-in.** |
| C. 3D head (Three.js, Ready Player Me style) | Different product; loses "any photo talks". | Dropped. |

Both renderers consume the same per-frame deformation output (section 6.4), so they differ only in drawing. Default: `renderer: "auto"` picks WebGL2, falls back to Canvas 2D if context creation fails or the context is lost and cannot be restored. Developer can force either.

### 4.2 Studio output

| Option | Trade-off | Decision |
|---|---|---|
| A. Export bundle file, developer self-hosts | No backend, ships fast, static site. | **v1.** |
| B. Hosted avatars by id (`loadAvatar("av_123")`) | Easier for devs, path to monetisation, but needs auth, storage, keys, billing. | Later version. SDK API must allow adding it without breaking changes. |

### 4.3 Lip-sync input

FFT-only (reference app) reacts to any stream but blurs bilabials and dentals. Viseme-only needs a timeline every vendor exposes differently and goes silent without one. **Decision: hybrid.** FFT always drives mouth openness (loudness); visemes, when supplied, drive mouth shape. No timeline means FFT-only shape estimation.

## 5. Repository layout

pnpm monorepo in `D:\ShaikCode\Avatar`:

```
packages/
  sdk/            core library (ESM, typed), subpath exports below
apps/
  studio/         Vite + React SPA, static build
  site/           Astro marketing site + docs, static build
docs/             this spec, plans
avatar-assets/    untrusted reference material (unchanged, not a workspace package)
```

SDK subpath exports:

| Import | Contents | Loads MediaPipe |
|---|---|---|
| `live-avatar-sdk` | player: `createAvatar`, `loadAvatar`, types | no |
| `live-avatar-sdk/create` | photo-to-avatar pipeline | yes, lazily |
| `live-avatar-sdk/react` | `<LiveAvatar>` component, `useLiveAvatar` hook | no |
| `live-avatar-sdk/element` | `<live-avatar>` custom element (self-registering) | no |
| `live-avatar-sdk/visemes` | vendor adapters (ElevenLabs, Azure) | no |

Package name is open (section 12).

## 6. SDK design

### 6.1 Avatar bundle format (v1)

An avatar is a JSON manifest plus one image.

`avatar.json`:
```json
{
  "format": "live-avatar",
  "version": 1,
  "name": "Maya",
  "image": "avatar.webp",
  "size": 640,
  "style": "photo",
  "landmarks": "<base64: 478 x [x,y] as Uint16 over range [-0.25, 1.25]>",
  "colors": { "lip": "#b5655e", "eye": "#e9e4df" },
  "teethVisible": false,
  "createdWith": "studio@1.0.0"
}
```

- `image` is a path relative to the manifest URL, or a `data:` URL for single-file use.
- `style`: `"photo"` or `"vector"`.
- Landmarks: all 478 MediaPipe FaceLandmarker points (468 face mesh + 10 iris points, indexes 468-477). Irises are kept because gaze moves iris vertices; dropping them would force a format v2 later. (Builder-check call, owner may override.)
- Landmark encoding: 956 floats, each mapped to `round((v + 0.25) / 1.5 * 65535)`, little-endian Uint16, base64. About 2.6 KB.
- Image is 640x640, RGBA (WebP with alpha; PNG fallback if the browser cannot encode WebP alpha).
- The SDK validates the manifest on load (format, version, landmark count) and fails with a typed error.

Studio exports a `.zip` with `avatar.json` + image, and a single-file `avatar.json` variant with embedded data URL.

### 6.2 Public API (shape, not final names)

```ts
const avatar = await createAvatar({
  container: HTMLElement,          // SDK owns a canvas inside it
  avatar: "https://cdn.example.com/maya/avatar.json" | AvatarBundle,
  renderer?: "auto" | "webgl" | "canvas2d",
  size?: number,                   // CSS px; internal resolution capped at 768
  behavior?: Partial<BehaviorOptions>, // blink rate, nod strength, gaze, idle motion
});

avatar.attachAudio(source: HTMLMediaElement | MediaStream | AudioNode);
avatar.attachMicrophone(stream: MediaStream);   // optional, drives listening reactions
avatar.setVisemes(timeline: VisemeTimeline, clock?: AudioClock);
avatar.pushVisemes(events: VisemeEvent[]);       // streaming append
avatar.clearVisemes();
avatar.setState("idle" | "listening" | "talking" | "auto");
avatar.swapAvatar(next);                         // crossfade
avatar.on("ready" | "error" | "rendererfallback" | "statechange", fn);
avatar.destroy();
```

- The SDK creates its own `AudioContext` unless one is passed in, and resumes it on first user gesture if suspended.
- Attaching an `HTMLMediaElement` uses `createMediaElementSource` and routes through to the destination so the developer's audio still plays. Attaching a `MediaStream` analyses only (no playback, the developer plays it).
- Pauses rendering when the canvas is offscreen (IntersectionObserver) or the tab is hidden.
- Multiple avatars per page are supported from v1 (playground grid, multi-character roleplay): one shared `AudioContext` and one shared `requestAnimationFrame` scheduler per page, each instance with its own canvas and renderer context. Browsers cap live WebGL contexts (~16), so docs state a soft limit of 8 live WebGL avatars; beyond that, `"auto"` picks Canvas 2D. `destroy()` releases the instance's context and detaches its audio nodes without closing the shared `AudioContext`. (Builder-check call.)

React: `<LiveAvatar avatar={url} audio={ref|stream} visemes={timeline} />`.
Element: `<live-avatar src="/maya/avatar.json"></live-avatar>` with `.attachAudio()` etc. on the element.

### 6.3 Audio analysis (FFT)

Re-implemented from research section 4.1:
- `AnalyserNode`, `fftSize 1024`, smoothing 0.4.
- RMS from time-domain data; decaying peak tracker; gated, normalised loudness; `open = loudness^0.85` with asymmetric attack/release smoothing.
- Three bands: low 150-1200 Hz (roundness), mid 1200-4300 Hz and high 4300-10000 Hz (width).
- Output per frame: `{ open, width, round, energy }`, all 0..1.
- Constants are defaults in `BehaviorOptions`, tunable.

### 6.4 Mouth and face model

Single shared deformation core used by both renderers:

- **Topology:** fixed triangulation of the 468 MediaPipe face mesh points (MediaPipe publishes the canonical triangle list), plus split inner lip rings so the mouth opens, plus outer rings beyond the jawline so the head moves rigidly against the static shoulders/background.
- **Per-vertex weight channels** computed once per avatar: `jaw`, `wide`, `round`, `smile`, `lidUpper`, `lidLower`, `gazeX`, `gazeY`, `brow`, `head`.
- **Per frame:** a parameter vector (`jawOpen, mouthWide, mouthRound, lipPress, lidClose, gaze, brow, headTilt, headNod, headLean`) is turned into displaced vertex positions. Renderers receive `{ vertices: Float32Array, mouth: MouthInterior }`.
- **Mouth interior:** drawn inside the displaced inner-lip loop when `jawOpen > ~0.004`: dark cavity tinted by lip hue, upper/lower teeth arches (skipped if `teethVisible`), tongue. WebGL draws it in a shader pass; Canvas 2D draws it with gradients and paths.

### 6.5 Visemes

- Internal set: 15 visemes `sil PP FF TH DD kk CH SS nn RR aa E ih oh ou` (Oculus/ARKit-style naming).
- Each viseme maps to a target `{ mouthWide, mouthRound, lipPress, jawOpenMax, tongueUp }`.
- Blending: targets cross-fade with short co-articulation windows (~60 ms ease). FFT `open` scales jaw opening, capped by the viseme's `jawOpenMax`. `PP` forces lips closed regardless of loudness (the bilabial fix).
- `VisemeTimeline = { t: number /*seconds*/, viseme: VisemeId, weight?: number }[]`.
- **Clock:** for `HTMLMediaElement` the clock is `element.currentTime` by default. For streams the developer passes an `AudioClock` (`() => seconds`) or a start time; `pushVisemes` supports streaming TTS that delivers timing in chunks.
- **Adapters in `live-avatar-sdk/visemes`:**
  - Azure Speech viseme events (ids 0-21) to internal set.
  - ElevenLabs character alignment (`characters`, `character_start_times_seconds`) to visemes through a rule-based grapheme mapper (English first).
  - Generic phoneme list (ARPAbet/IPA) to visemes, so other vendors (Cartesia, Deepgram, Polly speech marks) can be wired by the developer.
- If the timeline drifts or runs out, shape falls back to FFT estimation smoothly.

### 6.6 Motion and micro-life

Re-implemented from research section 4.2 item 4:
- States: `talking` (open > 0.08, 800 ms hold), `listening` (mic RMS > 0.012, 1600 ms hold), `idle`. Developer can force a state.
- Second-order spring dampers: head tilt (0.45 Hz, zeta 1, max 4 deg), nod (2.1 Hz, zeta 0.55, triggered on speech onsets and listening backchannels), lean (0.35 Hz, zeta 1).
- Gaze micro-saccades every 0.5-2.4 s, aversions 0.45-1.2 s (35% chance of blink after).
- Blinks 150-240 ms, 15% double blink, interval 1.8-4.6 s talking, longer idle.
- All randomness through a seedable PRNG so tests and demos are deterministic.

### 6.7 Renderers

Both implement one interface: `init(canvas, bundle, topology)`, `draw(frame)`, `resize()`, `destroy()`, emit `lost` on failure.

- **WebGL2:** portrait texture, static index buffer, dynamic vertex buffer updated per frame, background/shoulders as a full quad under the head mesh, mouth interior pass, premultiplied alpha, handles `webglcontextlost` / restored.
- **Canvas 2D:** pre-rendered static exterior, per-triangle affine warp of only triangles that moved beyond a threshold, edge expansion against seams, mouth interior with 2D paths.

Performance targets: WebGL2 60 fps on a mid-range Android phone at 512 px; Canvas 2D 30 fps on the same device; SDK player bundle under 60 KB gzip (excluding `/create`). Test device not yet named by the owner; until then, verify with Chrome DevTools mid-tier mobile CPU throttling (4x).

**Visual quality bar (owner decision, 2026-12-09):** v1 is done when it is clearly better than the reference app on wide jaw opens and on b/m/p bilabials, judged by the owner from recorded side-by-side clips (same portrait, same audio). The playground provides a record button that captures a canvas clip for this review.

### 6.8 Creation pipeline (`live-avatar-sdk/create`)

Re-implemented from research section 2.2:

```ts
const result = await createAvatarFromPhoto(file, {
  style: "photo" | "vector",
  removeBackground: true,
  mediapipe?: { wasmBase?: string; modelUrl?: string }, // self-host option
  onProgress?: (step) => void,
});
// result: { ok: true, bundle, preview } | { ok: false, reasons: QualityIssue[] }
```

Steps:
1. Input JPG/PNG/WEBP up to 15 MB; decode via `createImageBitmap` (EXIF orientation honoured).
2. MediaPipe FaceLandmarker (IMAGE mode, 1 face), lazy-loaded. Default model/wasm URLs point to the public MediaPipe CDN; developer can self-host.
3. Quality gate, returns all failing reasons with human messages: `noFace`, `multipleFaces`, `tooSmall` (eye distance < 36 px), `turned` (< 0.58), `tilted` (> 14 deg), `mouthOpen` (> 0.16), `cutOff`.
4. Normalised 640x640 crop with landmark remap (anchor and scale factors from research), `tight` flag.
5. Background removal by RGB-plane fit and protected flood fill with feathering; skipped with a note if the backdrop is not plain (residual > threshold).
6. Optional vector style: blur, 18-colour K-means, mode smoothing, saturation blend, eye-detail restore.
7. Lip/eye colour sampling, teeth-visible detection, landmark encoding, image encode.

Heavy pixel steps run in a Web Worker with OffscreenCanvas where supported, main thread otherwise.

## 7. Studio (`apps/studio`)

Static Vite + React SPA, no backend, no analytics on photos.

Flow: upload or webcam capture, then quality check with clear fix-it messages, then crop preview, then background toggle and photo/vector style toggle, then live preview talking (built-in sample audio clips, or upload an audio file, or speak into the mic), then name it, then export (`.zip` and single-file JSON).

Also: open an existing bundle to preview it; copy-paste code snippet for vanilla/React/element pre-filled with the bundle name. Avatars in progress are kept in IndexedDB only.

## 8. Marketing site (`apps/site`)

Astro static site:
- Hero with a live talking avatar (starter avatar + sample audio, play on click), "no video streaming, runs in the browser" pitch.
- Live playground: pick starter avatar, renderer toggle, FFT vs viseme toggle to show the difference.
- Install and quick-start snippets (npm, CDN script tag).
- Docs: API reference, bundle format, audio sources (OpenAI Realtime, ElevenLabs, LiveKit, plain `<audio>`), viseme adapters, creation pipeline, browser support.
- Link to studio.

## 9. Starter avatars

The site, studio previews and docs need a small set of our own avatars (target 6, mixed). They must have clear rights: AI-generated portraits from a model whose terms allow commercial use, or real people with signed consent. Reference-app portraits are excluded. Sourcing is an open question (section 12).

**Development and tuning faces (owner decision, 2026-12-09):** until our own starter avatars exist, the 54 reference portraits in `avatar-assets/realistic` and `avatar-assets/vector` may be used **locally for tuning only**. Rules:
- Only the PNG images are used, loaded by path at dev time (e.g. a local-only env var pointing at `avatar-assets/`). The reference JS bundles are never imported or executed.
- Never copied into `packages/`, `apps/`, test fixtures, build output, the site or the studio. Never shipped or published.
- Landmarks for them are produced by our own `/create` pipeline, not taken from the reference app's data.
- Swapped out for our own faces before any public release.

Automated tests do not depend on reference images: fixtures use the MediaPipe canonical face geometry as landmarks plus a procedurally generated face texture (builder-check call).

## 10. Testing

- Vitest unit tests for pure modules, 80%+ coverage: FFT feature extraction (synthetic sine/noise buffers), landmark encode/decode round trip, quality gate geometry, crop math, background plane fit, K-means, spring dampers, viseme mapping and blending, adapters, manifest validation.
- Deformation core tested on fixture landmarks: given parameters, vertex displacements match snapshots.
- Renderers: Playwright screenshots of a fixture avatar at fixed parameters (seeded PRNG), both renderers, compared with tolerance.
- Creation pipeline: integration test on a small set of our own consented/fixture photos (not reference assets).
- Studio and site: Playwright smoke flows (upload to export; hero demo plays).

## 11. Left to the builder

- Final module/file names, internal API naming, build tooling details (Vite library mode or tsup).
- Exact shader code, triangulation source handling, mouth interior art.
- Exact viseme target values and co-articulation curves (tune by eye in the playground).
- Studio and site visual design (follow normal design process when built).
- Worker vs main-thread split details.

## 12. Open questions for the owner (deferred, not blocking the build)

1. ~~Package name~~ Decided 2026-12-09: `live-avatar-sdk` (npm, unscoped), element `<live-avatar>`, React `<LiveAvatar>`, bundle format id `"live-avatar"`. Owner aware HeyGen markets a product named "LiveAvatar".
2. License (open source MIT/Apache, source-available, or proprietary/paid). No license file until decided.
3. Starter avatar sourcing (AI-generated vs consented photos) and who produces them. Required before public release.
4. Domain and hosting for the site and studio.
5. Named mid-range Android test device.
