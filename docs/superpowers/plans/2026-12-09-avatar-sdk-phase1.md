# Avatar SDK Phase 1 (packages/sdk) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the client-side live avatar SDK: bundle loading, face rig, audio and viseme lip-sync, micro-life motion, WebGL2 and Canvas 2D renderers, the in-browser photo-to-avatar pipeline, React and custom-element wrappers, and a dev playground.

**Architecture:** One pure, framework-free core computes per-frame face parameters (audio features + visemes + motion) and deforms a 478-landmark rig into vertex positions. Two renderers draw the same frame. The creation pipeline is a separate lazy entry that owns MediaPipe. Wrappers are thin.

**Tech Stack:** Node 26, pnpm 12, TypeScript 7 (strict), Vite 8 (library mode), Vitest 5 (node project + browser project via Playwright Chromium), `@mediapipe/tasks-vision` 1.3.x, `fflate` (zip export), React 19 (optional peer).

**Spec:** `docs/superpowers/specs/2026-12-09-avatar-sdk-design.md`. Studio (`apps/studio`) and site (`apps/site`) get their own plans after this one.

## Global Constraints

- Work in `D:\ShaikCode\Avatar`. It is not a git repo, and the owner forbids git actions unless asked. Every "Checkpoint" step means: run the full test command and confirm it is green. Never commit, init or push.
- Package name `live-avatar-sdk` (decided). Element `<live-avatar>`, React component `<LiveAvatar>`, bundle format id `"live-avatar"`. No LICENSE file (license undecided).
- Subpath exports exactly: `.`, `./create`, `./react`, `./element`, `./visemes`. Only `./create` may import `@mediapipe/tasks-vision` or `fflate`.
- Player bundle (`.` entry and everything it pulls in) under 60 KB gzip.
- TypeScript strict. Public objects are readonly and never mutated (bundles, manifests, timelines, options, state returned from step functions). Documented exception: per-frame numeric buffers inside deform and renderers are preallocated and reused to stay allocation-free at 60 fps.
- Functions under 50 lines, files under 400 lines. No `console.log` in library code.
- Bundle format v1: 478 landmarks (468 mesh + 10 iris, indexes 468-477), Uint16 over `[-0.25, 1.25]`, base64, crop 640x640.
- Reference portraits (`avatar-assets/`) are never copied into `packages/`, fixtures or build output, and reference JS is never imported or executed. The playground loads them only through a file picker at dev time.
- No em dashes in code, comments or docs. No AI attribution anywhere.
- All randomness goes through the seedable PRNG from Task 9.
- Test commands: `pnpm --filter live-avatar-sdk test` (node project), `pnpm --filter live-avatar-sdk test:browser` (Chromium project), `pnpm --filter live-avatar-sdk test:all` (both + coverage, threshold 80% lines on node project).

## Review Focus

1. **Suspended AudioContext (autoplay policy):** creating an avatar before any user gesture must not throw; it idles (blinks, gaze) and starts lip-sync once the context resumes on the first `pointerdown`/`keydown`. Test in Task 13.
2. **Same `<audio>` element attached twice, or to two avatars:** `createMediaElementSource` throws on a second call; the shared tap must reuse one source node per element. Test in Task 7.
3. **Viseme timeline that is unsorted, has unknown ids or NaN times, or whose clock jumps backwards (seek):** normalised, never throws, samples correctly after the jump. Test in Task 8.
4. **Bad photo input** (wrong MIME, over 15 MB, 8000 px wide, EXIF-rotated): typed `INVALID_INPUT` error or a downscaled, upright decode, never a hang. Test in Task 14.
5. **WebGL context lost mid-session:** avatar switches to Canvas 2D, emits `rendererfallback`, and keeps animating. Test in Task 13.

---

### Task 1: Workspace scaffold and landmark codec

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `tsconfig.base.json`, `.gitignore` (node_modules, dist, coverage, `*.local.*`)
- Create: `packages/sdk/package.json` (exports map per Global Constraints, scripts `build`, `dev`, `test`, `test:browser`, `test:all`), `packages/sdk/tsconfig.json`, `packages/sdk/vite.config.ts` (lib mode, 5 entries), `packages/sdk/vitest.config.ts` (projects `node`: `src/**/*.test.ts`; `browser`: `src/**/*.browser.test.ts`, Playwright Chromium headless)
- Create: `packages/sdk/src/core/landmarks-codec.ts`, `packages/sdk/src/core/errors.ts`
- Create entry stubs: `src/index.ts`, `src/create/index.ts`, `src/react/index.tsx`, `src/element/index.ts`, `src/visemes/index.ts`
- Test: `packages/sdk/src/core/landmarks-codec.test.ts`

**Interfaces:**
- Produces: `LANDMARK_COUNT = 478`, `LANDMARK_FLOATS = 956`, `encodeLandmarks(points: Float32Array): string`, `decodeLandmarks(b64: string): Float32Array` (throws `AvatarError` code `INVALID_MANIFEST` on wrong length)
- Produces: `class AvatarError extends Error { readonly code: AvatarErrorCode }`, `type AvatarErrorCode = "INVALID_MANIFEST" | "UNSUPPORTED_VERSION" | "IMAGE_LOAD_FAILED" | "NO_RENDERER" | "INVALID_INPUT" | "DETECTION_FAILED"`

- [ ] **Step 1: Write failing tests**
  - `round-trips 956 floats within 1/43690` (quantisation step 1.5/65535): random values in `[-0.25, 1.25]`.
  - `clamps values outside [-0.25, 1.25]`: `-1` decodes to `-0.25`, `2` to `1.25`.
  - `encodes to 2552 base64 chars` (1912 bytes).
  - `rejects wrong length`: `decodeLandmarks(encode of 936 floats)` throws `AvatarError` with `code === "INVALID_MANIFEST"`.
- [ ] **Step 2:** `pnpm install` then `pnpm --filter live-avatar-sdk test`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** codec: `u = round((clamp(v) + 0.25) / 1.5 * 65535)`, little-endian `DataView`, base64 via `btoa`/`atob` over a binary string (works in browser and Node 26).
- [ ] **Step 4:** Run tests. Expected: PASS. Also `pnpm --filter live-avatar-sdk build` succeeds with 5 entry outputs.
- [ ] **Step 5: Checkpoint.**

### Task 2: Manifest validation and `loadAvatar`

**Files:**
- Create: `src/core/bundle.ts`
- Test: `src/core/bundle.test.ts`, `src/core/bundle.browser.test.ts`

**Interfaces:**
- Consumes: Task 1 codec and errors.
- Produces:
  ```ts
  type AvatarStyle = "photo" | "vector";
  interface AvatarManifest { readonly format: "live-avatar"; readonly version: 1; readonly name: string; readonly image: string; readonly size: number; readonly style: AvatarStyle; readonly landmarks: string; readonly colors: { readonly lip: string; readonly eye: string }; readonly teethVisible: boolean; readonly createdWith?: string }
  interface AvatarBundle { readonly manifest: AvatarManifest; readonly landmarks: Float32Array; readonly image: ImageBitmap }
  parseManifest(json: unknown): AvatarManifest
  loadAvatar(src: string | AvatarManifest, opts?: { baseUrl?: string; fetch?: typeof fetch }): Promise<AvatarBundle>
  ```

- [ ] **Step 1: Write failing node tests** for `parseManifest`:
  - valid manifest returns a frozen object equal to input.
  - `format !== "live-avatar"` throws `INVALID_MANIFEST`; `version: 2` throws `UNSUPPORTED_VERSION`; non-hex `colors.lip` throws `INVALID_MANIFEST`; landmarks of wrong length throw `INVALID_MANIFEST`; missing `name` throws `INVALID_MANIFEST`.
- [ ] **Step 2: Write failing browser test** `loads relative image next to manifest`: serve a fixture manifest (built in-test from a 640x640 `OffscreenCanvas` blob URL as data URL) and assert `bundle.image.width === 640` and `bundle.landmarks.length === 956`. Plus `image 404 throws IMAGE_LOAD_FAILED` using a stub `fetch`.
- [ ] **Step 3:** Run both projects. Expected: FAIL.
- [ ] **Step 4: Implement.** Hand-written validator (no schema library, keeps player small). Resolve `image` with `new URL(manifest.image, manifestUrl)`; data URLs pass through. Decode with `createImageBitmap(blob, { premultiplyAlpha: "none" })`.
- [ ] **Step 5:** Run. Expected: PASS. **Checkpoint.**

### Task 3: Face indices, topology data and test fixtures

**Files:**
- Create: `scripts/gen-topology.mjs` (in `packages/sdk`), generated `src/face/topology-data.ts`
- Create: `src/face/indices.ts`, `src/testing/fixture.ts` (exported only to tests and playground, not from any public entry)
- Test: `src/face/topology.test.ts`, `src/testing/fixture.test.ts`

**Interfaces:**
- Produces from `topology-data.ts`: `FACE_TRIANGLES: Uint16Array`, `FACE_TRIANGLE_COUNT: number`, `CANONICAL_VERTICES: Float32Array` (468 x xyz), `CANONICAL_UVS: Float32Array` (468 x uv).
- Produces from `indices.ts` (MediaPipe face mesh indexes, exact):
  - `LIPS_INNER_UPPER = [78,191,80,81,82,13,312,311,310,415,308]`
  - `LIPS_INNER_LOWER = [78,95,88,178,87,14,317,402,318,324,308]`
  - `LIPS_OUTER_UPPER = [61,185,40,39,37,0,267,269,270,409,291]`, `LIPS_OUTER_LOWER = [61,146,91,181,84,17,314,405,321,375,291]`
  - `FACE_OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]`
  - `RIGHT_EYE = { outer: 33, inner: 133, upper: [246,161,160,159,158,157,173], lower: [7,163,144,145,153,154,155], iris: [468,469,470,471,472] }`
  - `LEFT_EYE = { outer: 263, inner: 362, upper: [466,388,387,386,385,384,398], lower: [249,390,373,374,380,381,382], iris: [473,474,475,476,477] }`
  - `RIGHT_BROW = [70,63,105,66,107]`, `LEFT_BROW = [300,293,334,296,336]`
  - `MOUTH_CORNERS = [61, 291]`, `INNER_LIP_MID = [13, 14]`, `NOSE_TIP = 1`, `CHIN = 152`, `FOREHEAD = 10`, `CHEEK_EDGES = [234, 454]`
  - `LIP_COLOR_PAIRS = [[178,181],[87,84],[14,17],[317,314],[402,405]]`
- Produces from `fixture.ts`: `fixtureLandmarks(): Float32Array` (956, normalised 0..1, face framed like a Task 15 crop, irises at eye-contour centroids with 4 points at radius 0.2 x eye width), `fixtureTexture(size: number): OffscreenCanvas` (skin ellipse, sclera, dark irises, lip-coloured lips, drawn at fixture landmark positions).

- [ ] **Step 1:** Write `gen-topology.mjs`: download `https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj`, parse `v`, `vt`, `f` lines (`f a/a b/b c/c`, 1-based), write `topology-data.ts` with a header comment naming the source URL and its Apache-2.0 license. Run it once; commit the generated file to the tree (no network at test time).
- [ ] **Step 2: Write failing tests:** `FACE_TRIANGLES.length === FACE_TRIANGLE_COUNT * 3`; every index `< 468`; every index in `FACE_OVAL`, lip and eye lists `< 478`; no duplicate in `FACE_OVAL`; fixture has 956 values all in `[0,1]`, chin (152) y > nose (1) y > forehead (10) y, right-eye outer (33) x < left-eye outer (263) x.
- [ ] **Step 3:** Run. Expected: FAIL until `indices.ts` and `fixture.ts` exist. Implement. Fixture projects `CANONICAL_VERTICES` orthographically (x, -y), scales so inter-eye distance is `0.148` and the eye-mouth midpoint sits at `(0.5, 0.522)`.
- [ ] **Step 4:** Run. Expected: PASS. **Checkpoint.**

### Task 4: Rig construction and deformation weights

**Files:**
- Create: `src/face/rig.ts`, `src/face/weights.ts`
- Test: `src/face/rig.test.ts`, `src/face/weights.test.ts`

**Interfaces:**
- Consumes: Task 3 topology and indices.
- Produces:
  ```ts
  interface RigWeights { readonly jaw: Float32Array; readonly wide: Float32Array; readonly round: Float32Array; readonly smile: Float32Array; readonly lidUpperR: Float32Array; readonly lidUpperL: Float32Array; readonly iris: Float32Array; readonly brow: Float32Array; readonly head: Float32Array }
  interface Rig { readonly size: number; readonly vertexCount: number; readonly positions: Float32Array /* px, xy */; readonly uvs: Float32Array; readonly indices: Uint16Array; readonly weights: RigWeights; readonly innerUpper: readonly number[]; readonly innerLower: readonly number[] /* vertex ids after split */; readonly pivot: readonly [number, number]; readonly faceScale: number /* inter-eye px */ ; readonly mouthWidth: number }
  buildRig(landmarks: Float32Array, size: number): Rig
  computeWeights(positions: Float32Array, base: { innerLower: readonly number[] ; vertexCount: number }, landmarks px): RigWeights
  ```

Rig rules:
- **Lip split:** duplicate inner-lower lip vertices except corners 78 and 308. Any triangle that uses an inner-lower vertex and whose centroid is below the inner-lip line (linear interpolation of upper/lower inner lip y at that x) is remapped to the duplicate.
- **Eye region:** triangles whose three vertices are all eye-contour vertices are replaced by a fan from the contour to the 5 iris points of that eye, so irises can translate.
- **Outer rings:** ring 1 = `FACE_OVAL` scaled 1.2x about the face centroid, ring 2 = 1.6x; band triangles connect oval to ring 1 and ring 1 to ring 2 as quad strips. Ring 2 has head weight 0 so the seam with the static backdrop is continuous.
- **Pivot** = chin (152) shifted down by 0.35 x face height (neck).

- [ ] **Step 1: Write failing tests** on `buildRig(fixtureLandmarks(), 640)`:
  - `vertexCount === 478 + 9 + 72` (9 duplicated lower-lip vertices, 2 rings of 36).
  - no triangle references both an inner-upper vertex and a duplicated inner-lower vertex.
  - all indices `< vertexCount`; `uvs` equal `positions / size`.
  - weights: `jaw[152] === 1`, `jaw[duplicate of 14] > 0.95`, `jaw[13] === 0`, `jaw[1] === 0`, `jaw[10] === 0`; `wide[61] > 0.9`, `wide[291] > 0.9`, `wide[1] === 0`; `lidUpperR[159] === 1`, `lidUpperR[145] === 0`, `lidUpperL[386] === 1`; `iris[468] === 1`, `iris[33] === 0`; `head` is 1 on all face vertices, 0.5 on ring 1, 0 on ring 2.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Weight falloffs use `smoothstep`. Jaw: 1 at or below the lower lip, fading to 0 between mouth-line y and 0.25 x face height above it, and horizontally to 0 beyond the cheek edges (234/454). Wide and smile: signed radial falloff around each mouth corner, radius 0.5 x mouth width. Lids: 1 on upper-lid vertices, 0.3 on the nearest brow ring. Brow: 1 on brow points, radius 0.6 x inter-eye.
- [ ] **Step 4:** Run. Expected: PASS. **Checkpoint.**

### Task 5: Deformation

**Files:**
- Create: `src/face/deform.ts`, `src/face/params.ts`
- Test: `src/face/deform.test.ts`

**Interfaces:**
- Consumes: Task 4 `Rig`.
- Produces:
  ```ts
  interface FaceParams { readonly jawOpen: number /*0..1*/; readonly mouthWide: number /*0..1*/; readonly mouthRound: number /*0..1*/; readonly lipPress: number /*0..1*/; readonly tongueUp: number /*0..1*/; readonly smile: number /*0..1*/; readonly lidCloseR: number; readonly lidCloseL: number /*0..1*/; readonly gazeX: number; readonly gazeY: number /*-1..1*/; readonly brow: number /*0..1*/; readonly headTilt: number; readonly headNod: number /*radians*/; readonly headLean: number /*0..1*/ }
  NEUTRAL_PARAMS: FaceParams
  deformRig(rig: Rig, p: FaceParams, out: Float32Array): Float32Array // writes and returns out (length rig.vertexCount*2)
  ```

Displacement constants (relative to rig measures, tunable later in playground): jaw down `0.55 x mouthWidth x jawOpen`; wide `+-0.18 x mouthWidth` outward; round pulls corners in `0.22 x mouthWidth` and pushes lips forward (scale toward lip centroid); lipPress collapses inner lip gap to 0; lids move upper lid to the matching lower-lid y; iris shift `0.25 x eye width` at gaze 1; brow up `0.08 x faceScale`; head tilt rotates about `pivot`, nod rotates about pivot on the vertical axis approximated as y-compression `cos`, lean scales about pivot by `1 + 0.03 x headLean`. Each displacement is multiplied by that vertex's weight; head transform is applied last, multiplied by `head` weight.

- [ ] **Step 1: Write failing tests:**
  - `neutral params leave positions unchanged` (exact).
  - `jawOpen 1 moves chin down by 0.55 x mouthWidth +- 1px, upper lip 13 unchanged`.
  - `jawOpen 1 opens gap: y(dup 14) - y(13) > 0.4 x mouthWidth`.
  - `lipPress 1 with jawOpen 1 keeps gap < 1px`.
  - `lidCloseR 1: |y(159) - y(145)| < 1px`, left eye unchanged.
  - `gazeX 1 moves 468 right by 0.25 x eye width +- 0.5px, eye corners unchanged`.
  - `headTilt 0.07 leaves ring 2 vertices unchanged`.
  - `does not allocate`: same `out` instance returned.
- [ ] **Step 2:** Run. FAIL. **Step 3:** Implement. **Step 4:** Run. PASS. **Checkpoint.**

### Task 6: Audio features (pure)

**Files:**
- Create: `src/audio/features.ts`
- Test: `src/audio/features.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface AudioFeatures { readonly open: number; readonly width: number; readonly round: number; readonly energy: number } // 0..1
  interface FeatureState { readonly peak: number; readonly open: number }
  interface AudioTuning { readonly attack: number /*0.6*/; readonly release: number /*0.4*/; readonly gate: number /*0.2*/; readonly range: number /*0.55*/; readonly curve: number /*0.85*/; readonly peakDecay: number /*0.996*/; readonly peakFloor: number /*0.02*/ }
  DEFAULT_AUDIO_TUNING: AudioTuning
  INITIAL_FEATURE_STATE: FeatureState
  computeFeatures(time: Float32Array, freq: Uint8Array, sampleRate: number, prev: FeatureState, tuning?: AudioTuning): { features: AudioFeatures; state: FeatureState }
  ```

Exact math (spec 6.3): `rms`; `peak = max(rms, peakDecay*prev.peak, peakFloor)`; `l = clamp((rms - gate*peak)/(range*peak))`; `target = l^curve`; `open = prev.open + (target - prev.open) * (target > prev.open ? attack : release)`. Bands by bin `i` with `hz = i * sampleRate / (2 * freq.length)`: low 150-1200, mid 1200-4300, high 4300-10000; `total = low+mid+high`; `round = clamp(low/total*1.6)`, `width = clamp((mid+high)/total*1.4)`; both 0 when `total === 0`. `energy = clamp(rms / peak)`.

- [ ] **Step 1: Write failing tests:**
  - `silence gives open 0, width 0, round 0` (all-zero buffers).
  - `DC offset only (time all 0.001) after 200 frames of loud speech keeps open below 0.05`.
  - `loud 300 Hz sine: round > width`; `loud 3 kHz sine: width > round` (synthesise freq bins from a simple magnitude spike).
  - `attack faster than release`: open after 1 loud frame from 0 equals `0.6 x target`; after 1 silent frame from 1 equals `0.6` (1 - 0.4).
  - `returns new state objects, never mutates prev` (`Object.isFrozen` input stays equal).
- [ ] **Step 2-4:** Run FAIL, implement, run PASS. **Checkpoint.**

### Task 7: Shared audio tap

**Files:**
- Create: `src/audio/context.ts`, `src/audio/tap.ts`
- Test: `src/audio/tap.browser.test.ts`

**Interfaces:**
- Consumes: Task 6.
- Produces:
  ```ts
  getSharedAudioContext(override?: AudioContext): AudioContext // one per page unless override
  onFirstGestureResume(ctx: AudioContext): () => void // returns unsubscribe
  type AudioSourceInput = HTMLMediaElement | MediaStream | AudioNode
  interface AudioTap { attach(src: AudioSourceInput): void; attachMicrophone(stream: MediaStream): void; read(): { readonly speech: AudioFeatures; readonly micRms: number }; detach(): void }
  createAudioTap(ctx: AudioContext, tuning?: AudioTuning): AudioTap
  ```

Rules: `HTMLMediaElement` sources are cached in a `WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>` per context and connected to `ctx.destination` once, so playback continues and re-attaching reuses the node. `MediaStream` is analysed only (never connected to destination). Analyser `fftSize 1024`, `smoothingTimeConstant 0.4`. Mic analyser `fftSize 256`. `read()` returns zero features when the context is not `running`.

- [ ] **Step 1: Write failing browser tests:**
  - `attaching the same audio element to two taps does not throw` (Review Focus 2).
  - `oscillator node attached yields open > 0.3 within 30 reads` (OscillatorNode 300 Hz, gain 0.5).
  - `stream source is not routed to destination` (spy on `connect`).
  - `read() is zero while context suspended`.
  - `detach disconnects analysers but keeps the cached element source`.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 8: Visemes core (types, targets, timeline, mix)

**Files:**
- Create: `src/visemes/types.ts`, `src/visemes/targets.ts`, `src/visemes/timeline.ts`, `src/visemes/mix.ts`
- Test: `src/visemes/timeline.test.ts`, `src/visemes/mix.test.ts`

**Interfaces:**
- Consumes: Task 6 `AudioFeatures`.
- Produces:
  ```ts
  type VisemeId = "sil"|"PP"|"FF"|"TH"|"DD"|"kk"|"CH"|"SS"|"nn"|"RR"|"aa"|"E"|"ih"|"oh"|"ou"
  interface VisemeEvent { readonly t: number; readonly viseme: VisemeId; readonly weight?: number }
  type VisemeTimeline = readonly VisemeEvent[]
  type AudioClock = () => number
  interface VisemeTarget { readonly mouthWide: number; readonly mouthRound: number; readonly lipPress: number; readonly jawOpenMax: number; readonly tongueUp: number }
  VISEME_TARGETS: Readonly<Record<VisemeId, VisemeTarget>>
  normalizeTimeline(events: readonly unknown[]): VisemeTimeline // sorted by t, drops unknown ids / non-finite t
  appendTimeline(a: VisemeTimeline, b: readonly unknown[]): VisemeTimeline
  sampleTimeline(tl: VisemeTimeline, t: number): { readonly target: VisemeTarget; readonly active: boolean }
  interface MouthParams { readonly jawOpen: number; readonly mouthWide: number; readonly mouthRound: number; readonly lipPress: number; readonly tongueUp: number }
  mixMouth(fft: AudioFeatures, sample: { target: VisemeTarget; active: boolean }, prevMode: number, dt: number): { readonly mouth: MouthParams; readonly mode: number }
  ```

Pinned targets: `sil = {0,0,0,0.1,0}`, `PP = {mouthWide:0.1, mouthRound:0.1, lipPress:1, jawOpenMax:0, tongueUp:0}`, `aa.jawOpenMax = 1`, `ou.mouthRound = 1`, `oh.mouthRound >= 0.7`, `E.mouthWide >= 0.6`, `ih.mouthWide >= 0.7`, `TH.tongueUp = 1`, `DD.tongueUp >= 0.7`, `FF.lipPress >= 0.5`. Others are the builder's starting values, tuned in Task 19.

Rules: crossfade 60 ms (smoothstep) from previous event's target into the current one starting at the current event's `t`. `active` is false when the timeline is empty, `t < first.t`, or `t > last.t + 0.25`. Binary search by `t`, so a backwards clock simply samples the earlier event. Mix: `mode` eases toward 1 (active) or 0 over 120 ms. Viseme mouth: `jawOpen = min(fft.open, target.jawOpenMax)`, shape from target; FFT mouth: `jawOpen = fft.open, mouthWide = fft.width, mouthRound = fft.round, lipPress 0, tongueUp 0`. Output = lerp(FFT, viseme, mode), except `lipPress` from an active `PP` forces `jawOpen` to 0 at full mode.

- [ ] **Step 1: Write failing tests** (Review Focus 3 included):
  - `normalizeTimeline sorts and drops {viseme:"XX"} and {t:NaN}`.
  - `sample 30 ms into a PP after aa is halfway-ish: 0.3 < lipPress < 0.7`.
  - `sample after the 60 ms window equals the target exactly`.
  - `clock jump backwards from 2.0 s to 0.5 s returns the event active at 0.5 s`.
  - `inactive beyond last + 0.25 s and on empty timeline`.
  - `PP at full mode with loud fft keeps jawOpen 0` (bilabial fix).
  - `aa caps nothing: jawOpen equals fft.open`.
  - `mode reaches 1 after 120 ms of active samples at dt 1/60` and decays back to 0 after 120 ms inactive.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 9: Motion primitives and behaviour

**Files:**
- Create: `src/motion/prng.ts`, `src/motion/spring.ts`, `src/motion/blink.ts`, `src/motion/gaze.ts`, `src/motion/state.ts`, `src/motion/behavior.ts`
- Test: one `*.test.ts` per file

**Interfaces:**
- Consumes: Task 5 `FaceParams`, Task 6 `AudioFeatures`, Task 8 `MouthParams`.
- Produces:
  ```ts
  createPrng(seed: number): () => number // mulberry32, [0,1)
  interface SpringState { readonly x: number; readonly v: number }
  stepSpring(s: SpringState, target: number, freqHz: number, zeta: number, dt: number): SpringState // semi-implicit Euler, dt clamped to 1/30
  type ConversationState = "idle" | "listening" | "talking"
  stepConversationState(s: { state: ConversationState; lastTalk: number; lastListen: number }, input: { open: number; micRms: number; now: number /*ms*/; forced?: ConversationState }): typeof s
  interface BehaviorOptions { readonly blink: boolean; readonly gaze: boolean; readonly nodStrength: number /*default 1, 0..2*/; readonly idleMotion: boolean; readonly seed?: number; readonly audio: AudioTuning }
  DEFAULT_BEHAVIOR: BehaviorOptions
  interface Behavior { /* opaque readonly state */ }
  createBehavior(opts: BehaviorOptions): Behavior
  stepBehavior(b: Behavior, input: { dt: number; now: number; speech: AudioFeatures; micRms: number; mouth: MouthParams; forced?: ConversationState }): { readonly behavior: Behavior; readonly params: FaceParams; readonly state: ConversationState }
  ```

Exact values (spec 6.6): talking when `open > 0.08`, held 800 ms; listening when `micRms > 0.012`, held 1600 ms; talking wins over listening. Springs: tilt 0.45 Hz zeta 1 capped +-4 deg; nod 2.1 Hz zeta 0.55; lean 0.35 Hz zeta 1. Nod impulse on speech onset (open rises past 0.35 after staying below 0.1 for 150 ms) and every 1.5-3.5 s while listening, scaled by `nodStrength`. Blinks 150-240 ms closure, 15% double blink, interval 1.8-4.6 s talking and 2.5-6 s otherwise. Saccades every 0.5-2.4 s (amplitude up to 0.15), 20% of saccades are aversions lasting 0.45-1.2 s (amplitude 0.6-0.9), 35% of aversions trigger a blink. Lean target 0.3 talking, 0.6 listening, 0 idle.

- [ ] **Step 1: Write failing tests:**
  - prng: same seed gives same first 5 values; different seeds differ.
  - spring: critically damped step response settles within 2% after 2 s and never overshoots; zeta 0.55 overshoots.
  - state: open 0.2 at t=0 then 0 gives talking until t=800 ms and idle at 801 ms; talking beats listening; `forced` overrides.
  - blink: over 60 s of idle with seed 1, blink count between 10 and 24, every closure 150-240 ms (double blinks counted as 2).
  - gaze: over 60 s, every saccade interval within 0.5-2.4 s, every |gaze| <= 0.9.
  - behavior: same seed and inputs give identical params sequences; `headTilt` never exceeds 4 deg in radians; `blink: false` keeps lids at 0.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 10: Mouth interior geometry

**Files:**
- Create: `src/render/mouth.ts`, `src/render/types.ts`
- Test: `src/render/mouth.test.ts`

**Interfaces:**
- Consumes: Task 4 `Rig`, Task 5 deformed vertices and `FaceParams`.
- Produces:
  ```ts
  interface Arch { readonly points: Float32Array /* xy along arch */; readonly thickness: number }
  interface MouthInterior { readonly visible: boolean; readonly loop: Float32Array /* inner upper L->R then inner lower R->L */; readonly cavity: readonly [number, number, number] /* rgb 0..1 */; readonly upperTeeth: Arch | null; readonly lowerTeeth: Arch | null; readonly tongue: { readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number; readonly rgb: readonly [number, number, number] } }
  buildMouthInterior(rig: Rig, verts: Float32Array, p: FaceParams, colors: { lip: string }, teethVisible: boolean): MouthInterior
  interface Frame { readonly vertices: Float32Array; readonly mouth: MouthInterior; readonly opacity: number }
  interface Renderer { readonly kind: "webgl" | "canvas2d"; init(canvas: HTMLCanvasElement, bundle: AvatarBundle, rig: Rig): void; draw(frame: Frame): void; resize(px: number): void; destroy(): void; onLost(cb: () => void): void }
  ```

Rules: visible when `jawOpen > 0.004`. Cavity = lip hue, saturation capped 45%, lightness 9%. Teeth arches follow the inner lip curve, upper arch offset 0.06 x mouth width below the upper inner lip, lower arch 0.08 above the lower inner lip, both null when `teethVisible`. Tongue centred at 65% of the gap depth, raised by `tongueUp x 0.3 x gap`, hue shifted toward 355 deg.

- [ ] **Step 1: Write failing tests:** invisible at jawOpen 0.003; loop has 2 x 11 points; teeth null when `teethVisible`; tongue cy decreases as `tongueUp` rises; cavity lightness equals 0.09 for lip `#b5655e`.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 11: Canvas 2D renderer

**Files:**
- Create: `src/render/canvas2d.ts`
- Test: `src/render/canvas2d.browser.test.ts`

**Interfaces:**
- Consumes: Task 10 `Renderer`, `Frame`; Task 3 fixtures (tests).
- Produces: `createCanvas2DRenderer(): Renderer` (`kind === "canvas2d"`).

Rules: draw the full static image first (backdrop and shoulders), then for each triangle whose max vertex displacement from rest exceeds 0.2 px: clip to the triangle expanded 0.8 px along edge normals, `setTransform` from the rest-UV triangle to the deformed triangle, draw the image. Then the mouth interior: clip to `mouth.loop`, fill cavity with radial gradient, draw teeth arches (linear gradient, notches), tongue ellipse. Respects `devicePixelRatio`, internal size capped at 768.

- [ ] **Step 1: Write failing browser tests** using `fixtureTexture(640)` and `fixtureLandmarks()`:
  - `neutral frame matches source pixels`: sample 20 points, max channel diff <= 2.
  - `jawOpen 1 makes pixel between 13 and dup 14 dark` (luminance < 0.2).
  - `jawOpen 1 leaves forehead pixel (10) unchanged`.
  - `draw of 600 frames at jawOpen sine completes under 4 s` (rough perf guard on CI Chromium).
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 12: WebGL2 renderer

**Files:**
- Create: `src/render/webgl2.ts`, `src/render/shaders.ts`
- Test: `src/render/webgl2.browser.test.ts`

**Interfaces:**
- Consumes: Task 10 `Renderer`, `Frame`.
- Produces: `createWebGL2Renderer(): Renderer` (`kind === "webgl"`), `canCreateWebGL2(): boolean`.

Rules: portrait uploaded once as a texture (premultiplied alpha), static `uvs` and index buffers, one `DYNAMIC_DRAW` vertex buffer updated per frame with `bufferSubData`. Pass 1: full-quad backdrop. Pass 2: head mesh. Pass 3: mouth interior. Draw the cavity and tongue as a triangle fan over `mouth.loop` with a fragment shader for the radial gradient and tongue ellipse, and the teeth as quad strips along the arches. Pass 3 is stencil-clipped to the loop. Listen for `webglcontextlost` (call `preventDefault`, invoke `onLost` callbacks) and `webglcontextrestored` (re-init). `destroy` calls `WEBGL_lose_context.loseContext()` to free the slot.

- [ ] **Step 1: Write failing browser tests** (same 3 pixel assertions as Task 11, read via `readPixels`), plus:
  - `context loss triggers onLost` (use `WEBGL_lose_context`).
  - `destroy releases the context` (`gl.isContextLost()` true after destroy).
  - `webgl and canvas2d outputs agree at jawOpen 0.5`: mean abs diff over the face box below 6/255.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 13: Runtime: scheduler, `createAvatar`, renderer selection

**Files:**
- Create: `src/runtime/scheduler.ts`, `src/runtime/select.ts`, `src/runtime/emitter.ts`, `src/runtime/avatar.ts`
- Modify: `src/index.ts` (public exports: `createAvatar`, `loadAvatar`, `AvatarError`, all public types)
- Test: `src/runtime/select.test.ts`, `src/runtime/scheduler.test.ts`, `src/runtime/avatar.browser.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5, 7, 8, 9, 10, 11, 12.
- Produces:
  ```ts
  subscribeFrame(cb: (now: number, dt: number) => void): () => void // one shared rAF; dt clamped to 0.1 s
  MAX_LIVE_WEBGL = 8
  selectRenderer(pref: "auto" | "webgl" | "canvas2d", liveWebgl: number, webglAvailable: boolean): "webgl" | "canvas2d"
  interface CreateAvatarOptions { container: HTMLElement; avatar: string | AvatarManifest | AvatarBundle; renderer?: "auto" | "webgl" | "canvas2d"; size?: number; behavior?: Partial<BehaviorOptions>; audioContext?: AudioContext }
  type AvatarEvent = "ready" | "error" | "rendererfallback" | "statechange"
  interface LiveAvatar { readonly renderer: "webgl" | "canvas2d"; readonly state: ConversationState; attachAudio(src: AudioSourceInput): void; attachMicrophone(stream: MediaStream): void; setVisemes(tl: readonly unknown[], clock?: AudioClock): void; pushVisemes(events: readonly unknown[]): void; clearVisemes(): void; setState(s: ConversationState | "auto"): void; swapAvatar(next: string | AvatarManifest | AvatarBundle, opts?: { crossfadeMs?: number }): Promise<void>; on(ev: AvatarEvent, fn: (detail: unknown) => void): () => void; destroy(): void }
  createAvatar(opts: CreateAvatarOptions): Promise<LiveAvatar>
  ```

Rules: per frame, `tap.read()`, then `sampleTimeline(timeline, clock())`, then `mixMouth`, then `stepBehavior`, then `deformRig`, then `buildMouthInterior`, then `renderer.draw`. Default clock: the attached media element's `currentTime`; if none, seconds since `setVisemes` was called. Pause when the `IntersectionObserver` reports offscreen or `document.hidden`. `selectRenderer("auto")` picks canvas2d when `liveWebgl >= 8` or WebGL2 is unavailable. On `onLost` with no restore within 500 ms, swap to Canvas 2D and emit `rendererfallback`. `swapAvatar` stacks a second canvas, fades it in over `crossfadeMs` (default 300), then destroys the old one. `destroy` unsubscribes the frame, disconnects the tap, and destroys the renderer, but does not close the shared `AudioContext`.

- [ ] **Step 1: Write failing tests:**
  - node: `selectRenderer("auto", 8, true) === "canvas2d"`, `("auto", 0, false) === "canvas2d"`, `("webgl", 0, true) === "webgl"`; scheduler runs one rAF loop for 3 subscribers and stops when all unsubscribe (fake rAF).
  - browser: `ready fires and canvas is in container`; `suspended AudioContext: createAvatar resolves, frames render, no throw` (Review Focus 1); `context loss switches to canvas2d and emits rendererfallback, frames keep rendering` (Review Focus 5); `9th auto avatar on one page uses canvas2d`; `destroy removes canvas and leaves shared context state unchanged`; `setVisemes with PP timeline + loud oscillator keeps mouth closed pixel bright`; `container scrolled offscreen stops draw calls, scrolling back resumes` (spy on `renderer.draw`).
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint:** also run `build` and confirm the `.` entry is under 60 KB gzip (`node scripts/size-check.mjs`, which gzips `dist/index.js` plus its static imports and exits 1 above 61440 bytes).

### Task 14: Create pipeline: input, detection, quality gate

**Files:**
- Create: `src/create/input.ts`, `src/create/detect.ts`, `src/create/quality.ts`, `src/create/pixels.ts`
- Test: `src/create/quality.test.ts`, `src/create/input.browser.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface Pixels { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number } // RGBA, also used by Tasks 15-17
  MAX_INPUT_BYTES = 15 * 1024 * 1024; MAX_DETECT_SIDE = 2048
  decodeInput(file: Blob): Promise<ImageBitmap> // INVALID_INPUT for wrong MIME (jpeg/png/webp only) or > 15 MB; EXIF upright via imageOrientation "from-image"; downscaled so max side <= 2048
  interface MediaPipeOptions { readonly wasmBase?: string; readonly modelUrl?: string }
  detectFaces(img: ImageBitmap, mp?: MediaPipeOptions): Promise<readonly Float32Array[]> // each 956 normalised; numFaces 2; lazy dynamic import
  type QualityCode = "noFace" | "multipleFaces" | "tooSmall" | "turned" | "tilted" | "mouthOpen" | "cutOff"
  interface QualityIssue { readonly code: QualityCode; readonly message: string }
  checkQuality(faces: readonly Float32Array[], width: number, height: number): readonly QualityIssue[]
  ```

Defaults: `wasmBase = https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@<installed version>/wasm`, `modelUrl = https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`. The landmarker is cached per `(wasmBase, modelUrl)` after the first load.

Gate formulas (spec 6.8, px = normalised x image size):
- `tooSmall`: distance between iris centres 468 and 473 < 36 px.
- `turned`: `min(dR, dL) / max(dR, dL) < 0.58`, where `dR = |33 - 234|` and `dL = |263 - 454|`.
- `tilted`: `|atan2(y473 - y468, x473 - x468)| > 14 deg`.
- `mouthOpen`: `|13 - 14| / |61 - 291| > 0.16`.
- `cutOff`: any `FACE_OVAL` point outside `[0,1]`.
- With no faces, return only `noFace`. With two or more, return only `multipleFaces`.
- Messages are plain fix-it text, e.g. "Face the camera directly."

- [ ] **Step 1: Write failing tests:**
  - node: fixture passes with no issues; fixture rotated 20 deg flags `tilted`; fixture scaled to 30 px eye distance flags `tooSmall`; fixture with 14 moved down by 0.2 x mouth width flags `mouthOpen`; fixture shifted left by 0.6 flags `cutOff`; 0 faces gives `[noFace]` only.
  - browser (Review Focus 4): `text/plain blob throws INVALID_INPUT`; `16 MB blob throws INVALID_INPUT`; `8000x4000 PNG decodes to 2048x1024`; `EXIF orientation 6 JPEG decodes portrait` (fixture JPEG generated in test by writing an APP1 orientation tag).
- [ ] **Step 2-4:** FAIL, implement, PASS. `detectFaces` gets no unit test (network); it is exercised in Task 17's playground run. **Checkpoint.**

### Task 15: Create pipeline: crop, colours, teeth, export

**Files:**
- Create: `src/create/crop.ts`, `src/create/colors.ts`, `src/create/export.ts`
- Test: `src/create/crop.test.ts`, `src/create/colors.test.ts`, `src/create/export.browser.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 3, 14.
- Produces:
  ```ts
  CROP_SIZE = 640
  interface Crop { readonly scale: number; readonly tx: number; readonly ty: number; readonly tight: boolean }
  computeCrop(lm: Float32Array, width: number, height: number): Crop
  remapLandmarks(lm: Float32Array, width: number, height: number, crop: Crop): Float32Array // normalised to 640
  sampleColors(px: Pixels, lm640: Float32Array): { readonly lip: string; readonly eye: string }
  detectTeethVisible(px: Pixels, lm640: Float32Array): boolean
  buildManifest(input: { name: string; style: AvatarStyle; lm640: Float32Array; colors: { lip: string; eye: string }; teethVisible: boolean; image: string }): AvatarManifest
  encodeImage(canvas: OffscreenCanvas): Promise<{ readonly blob: Blob; readonly ext: "webp" | "png" }> // webp 0.92, png if webp alpha unsupported
  exportZip(manifest: AvatarManifest, image: { blob: Blob; ext: string }): Promise<Blob> // fflate zipSync: avatar.json + avatar.<ext>
  exportSingleFile(manifest: AvatarManifest, image: { blob: Blob }): Promise<AvatarManifest> // image as data URL
  ```

Crop math: `eyeMid = mid(468, 473)`, `mouthMid = mid(61, 291)`, anchor = `mid(eyeMid, mouthMid)`, all in px. `scale = 640 x ((0.148 / interEye) + (0.146 / eyeMouth)) / 2`. Place the anchor at `(0.500, 0.522) x 640`. No rotation. `tight` when any source edge maps inside a 0.20 x 640 margin of the output. Lip colour: median RGB across the midpoints of `LIP_COLOR_PAIRS`. Eye colour: 6 samples across each eye's horizontal centre line, keep the brightest with HSL saturation < 0.25. Teeth visible when the inner gap is above 0.03 x mouth width and the mean of the pixels inside the inner loop has luminance > 0.6 and saturation < 0.3.

- [ ] **Step 1: Write failing tests:**
  - crop: the fixture placed in a 1600x1200 image at random offset/scale remaps to within 1 px of `fixtureLandmarks()`; a face near the image edge gives `tight: true`.
  - colours: synthetic Pixels with lips painted `#b5655e` return that hex; with a white band inside the inner loop and gap > 0.03, `detectTeethVisible` is true.
  - export (browser): zip contains exactly `avatar.json` and `avatar.webp` (or png); single-file manifest passes `parseManifest` and `loadAvatar` round-trips it.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 16: Create pipeline: background removal, vector style, worker, entry

**Files:**
- Create: `src/create/background.ts`, `src/create/vectorize.ts`, `src/create/kmeans.ts`, `src/create/pixel-worker.ts`, `src/create/run-pixels.ts`
- Modify: `src/create/index.ts`
- Test: `src/create/background.test.ts`, `src/create/vectorize.test.ts`, `src/create/kmeans.test.ts`, `src/create/create.browser.test.ts`

**Interfaces:**
- Consumes: Tasks 14, 15, 9 (`createPrng`).
- Produces:
  ```ts
  removeBackground(px: Pixels, lm640: Float32Array): { readonly pixels: Pixels; readonly applied: boolean; readonly residual: number }
  kmeans(samples: Float32Array /* rgb */, k: number, iterations: number, rng: () => number): Float32Array /* k x rgb centroids */
  vectorize(px: Pixels, lm640: Float32Array, seed?: number): Pixels
  runPixelJob(job: { kind: "background" | "vectorize"; px: Pixels; lm640: Float32Array }): Promise<Pixels | ReturnType<typeof removeBackground>> // Worker + transfer when module workers and OffscreenCanvas exist, else inline
  interface CreateOptions { readonly style?: AvatarStyle; readonly removeBackground?: boolean; readonly name?: string; readonly mediapipe?: MediaPipeOptions; readonly onProgress?: (step: "decode" | "detect" | "check" | "crop" | "background" | "style" | "encode") => void }
  type CreateResult = { readonly ok: true; readonly bundle: AvatarBundle; readonly manifest: AvatarManifest; readonly image: { blob: Blob; ext: "webp" | "png" }; readonly preview: ImageBitmap; readonly tight: boolean; readonly backgroundRemoved: boolean } | { readonly ok: false; readonly reasons: readonly QualityIssue[] }
  createAvatarFromPhoto(file: Blob, opts?: CreateOptions): Promise<CreateResult>
  ```
- `./create` entry exports `createAvatarFromPhoto`, `exportZip`, `exportSingleFile`, `checkQuality`, and the types.

Background (spec 2.2 step 4): fit `c(x,y) = a0 + a1 x + a2 y` per channel by least squares over pixels with alpha > 250 in the top 4% rows and in the left/right 4% columns of the upper 55%. Mean residual > 9 means `applied: false` and pixels are returned unchanged. Otherwise flood-fill (4-connected, from every border pixel) through pixels within colour distance < 20 of the plane. Protect the face oval polygon dilated by 0.5 x face width and the neck box (oval bottom to image bottom, width = 0.6 x face width). Feather with a 3x3 alpha box blur on the cut edge.

Vectorize (spec 2.2 step 5): 4-pass separable premultiplied box blur radius 3; k-means k=18, 12 iterations, up to 24,000 opaque samples, seeded by luminance quantiles, Rec.601-weighted distance; 2 passes of 5x5 mode filter on labels; saturation x1.12; output = 0.85 x flat + 0.15 x blurred original; one softening pass; restore original eye pixels inside ellipses (`rx = 1.2 x halfEyeWidth`, `ry = 0.65 x halfEyeWidth`) with a smooth edge.

- [ ] **Step 1: Write failing tests:**
  - background: gradient backdrop + painted face gives `applied: true`, corner alpha 0, nose pixel alpha 255; noisy random backdrop gives `applied: false` and identical pixels.
  - kmeans: 3 well-separated colour clusters, k=3, recovers centroids within 2/255; same seed gives same output.
  - vectorize: output has at most 18 distinct colours outside the eye ellipses; eye-centre pixel equals the input.
  - create (browser, with `detectFaces` stubbed via module mock to return fixture landmarks on a fixture photo): `ok: true` with a 640 bundle; rejection photo (stub returns 2 faces) gives `ok: false, reasons[0].code === "multipleFaces"`; `onProgress` receives steps in order.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint:** confirm `dist/index.js` still has no reference to `tasks-vision` or `fflate` (`size-check.mjs` also asserts this).

### Task 17: Viseme adapters

**Files:**
- Create: `src/visemes/adapters/azure.ts`, `src/visemes/adapters/elevenlabs.ts`, `src/visemes/adapters/phonemes.ts`
- Modify: `src/visemes/index.ts` (exports the adapters, `VISEME_TARGETS`, types)
- Test: one `*.test.ts` per adapter

**Interfaces:**
- Consumes: Task 8 types and `normalizeTimeline`.
- Produces:
  ```ts
  fromAzureVisemes(events: readonly { visemeId: number; audioOffset: number /* 100 ns ticks */ }[]): VisemeTimeline
  fromElevenLabsAlignment(a: { characters: readonly string[]; character_start_times_seconds: readonly number[] }): VisemeTimeline
  fromPhonemes(p: readonly { phoneme: string; start: number }[], alphabet: "arpabet" | "ipa"): VisemeTimeline
  ```

Maps:
- **Azure 0-21:** 0 sil, 1 aa, 2 aa, 3 oh, 4 E, 5 RR, 6 ih, 7 ou, 8 oh, 9 aa, 10 oh, 11 aa, 12 kk, 13 RR, 14 nn, 15 SS, 16 CH, 17 TH, 18 FF, 19 DD, 20 kk, 21 PP. Time is `audioOffset / 1e7`.
- **ARPAbet (stress digits stripped):** AA AE AH AY AW to aa; EH EY to E; IH IY Y to ih; AO OW OY to oh; UH UW W to ou; ER R to RR; P B M to PP; F V to FF; TH DH to TH; T D to DD; K G NG HH to kk; CH JH SH ZH to CH; S Z to SS; N L to nn.
- **IPA:** the same groups by IPA symbol, with unknown symbols dropped.
- **ElevenLabs graphemes (English, lowercase):**
  - Digraphs first: th to TH, sh and ch to CH, ph to FF, ng to kk, oo to ou, ee to ih.
  - Then single letters: a aa, e E, i ih, o oh, u ou, y ih, b m p PP, f v FF, d t DD, c g k q x kk, j CH, s z SS, l n nn, r RR, w ou.
  - h extends the previous viseme.
  - Spaces and punctuation become sil.
  - Consecutive identical visemes are merged.

- [ ] **Step 1: Write failing tests:** Azure `[{visemeId:21, audioOffset:5_000_000}]` gives `[{t:0.5, viseme:"PP"}]`; ARPAbet `"M AH1 M"` gives PP, aa, PP; ElevenLabs "the map" gives TH, E, sil, PP, aa, PP with the right start times; "hello" merges the double l into one nn; unknown IPA symbol is dropped.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 18: React wrapper and custom element

**Files:**
- Create: `src/react/LiveAvatar.tsx`, `src/react/useLiveAvatar.ts`, `src/element/live-avatar.ts`
- Modify: `src/react/index.tsx`, `src/element/index.ts` (self-registers `live-avatar` if not already defined)
- Test: `src/react/react.browser.test.tsx`, `src/element/element.browser.test.ts`

**Interfaces:**
- Consumes: Task 13 `createAvatar`, `LiveAvatar`.
- Produces:
  ```ts
  useLiveAvatar(ref: RefObject<HTMLElement | null>, opts: Omit<CreateAvatarOptions, "container">): { readonly avatar: LiveAvatar | null; readonly error: AvatarError | null }
  LiveAvatar(props: { avatar: string | AvatarManifest | AvatarBundle; audio?: RefObject<HTMLMediaElement | null> | MediaStream | null; mic?: MediaStream | null; visemes?: VisemeTimeline; clock?: AudioClock; renderer?: "auto" | "webgl" | "canvas2d"; size?: number; behavior?: Partial<BehaviorOptions>; onReady?: (a: LiveAvatar) => void; onError?: (e: AvatarError) => void; className?: string }): JSX.Element
  // <live-avatar src renderer size> ; element.avatar: LiveAvatar | null; methods attachAudio, attachMicrophone, setVisemes, pushVisemes, clearVisemes; dispatches CustomEvents "ready", "error", "rendererfallback", "statechange"
  ```
- React is an optional peer dependency `^19`. The element entry must not import React.

- [ ] **Step 1: Write failing tests:** React: mounts a canvas and calls `onReady`; changing the `avatar` prop calls `swapAvatar` (not a remount); unmount calls `destroy`; StrictMode double-mount leaves exactly one canvas. Element: `src` attribute change swaps; removing the element destroys; `ready` event fires.
- [ ] **Step 2-4:** FAIL, implement, PASS. **Checkpoint.**

### Task 19: Dev playground, visual tests, size gate

**Files:**
- Create: `packages/sdk/playground/index.html`, `packages/sdk/playground/main.ts`, `packages/sdk/playground/record.ts`
- Create: `packages/sdk/src/visual.browser.test.ts`
- Modify: `packages/sdk/package.json` (`dev` runs Vite on `playground/`), `scripts/size-check.mjs` (from Task 13)

**Interfaces:**
- Consumes: all public entries plus `src/testing/fixture.ts`.
- Produces: playground page with these controls:
  - **Load bundle:** a file picker for `avatar.json` or a zip.
  - **Load photo:** a file picker that runs `createAvatarFromPhoto` and shows any quality issues. This is how reference portraits are loaded for local tuning; nothing is copied.
  - **Audio:** an audio file input, a mic toggle, and a renderer toggle (auto, webgl, canvas2d).
  - **Mouth mode:** FFT-only or with visemes, plus a viseme JSON file input (raw timeline, Azure, ElevenLabs or ARPAbet, picked from a select).
  - **Live sliders** for every `FaceParams` field (manual override) and for the `VISEME_TARGETS` values (tuning, with a copy-as-JSON button).
  - **Record:** canvas `captureStream(30)` plus the audio mixed through a `MediaStreamAudioDestinationNode` into `MediaRecorder`, downloaded as webm.
  - **FPS meter.**

- [ ] **Step 1: Write failing visual test:** fixture avatar, seed 1, both renderers, params `{jawOpen:0.6, gazeX:0.5, lidCloseR:0.5}`, screenshot of the canvas compared to stored baselines in `src/__screenshots__/` with 1% pixel tolerance (first run writes baselines; review them by eye, then rerun).
- [ ] **Step 2:** Run `test:browser`. Expected: baseline written, then PASS on rerun.
- [ ] **Step 3: Implement the playground.** Run `pnpm --filter live-avatar-sdk dev` and manually verify each control:
  - Load a reference portrait from `avatar-assets/realistic` through the picker. Expected: the quality gate passes and a bundle is produced.
  - Play an audio file. Expected: the mouth moves.
  - Load an Azure viseme JSON. Expected: b/m/p sounds close the lips.
  - Record a clip. Expected: a webm downloads with audio.
  - Turn on DevTools 4x CPU throttling. Expected: WebGL holds 60 fps at 512 px and Canvas 2D holds at least 30 fps.
- [ ] **Step 4: Tune** viseme targets and deform constants by eye on 3-4 reference portraits (local only), paste final values into `targets.ts` / `deform.ts`, rerun all tests (update visual baselines deliberately if constants changed).
- [ ] **Step 5: Quality bar handoff:** record side-by-side clips (same portrait, same audio): FFT-only vs viseme mode, plus wide jaw open lines. Save to `packages/sdk/playground/review/` (gitignored, local only) for owner review against the reference app.
- [ ] **Step 6: Final checkpoint:** `pnpm --filter live-avatar-sdk test:all` green with coverage >= 80%, `build` succeeds, `size-check.mjs` passes (< 60 KB gzip, no `tasks-vision`/`fflate` in the player entry), and a grep finds no em dash in `packages/sdk`: `grep -rn $'\u2014' packages/sdk/src packages/sdk/playground` returns nothing.
