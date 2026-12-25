# live-avatar-sdk

Client-side live talking avatars for the web. Pick one of the built-in avatars by id, gender or region and lip-sync it to any audio (TTS, WebRTC, OpenAI Realtime), with optional viseme timing. WebGL2 and Canvas 2D renderers. No video streaming, no per-minute cost.

Status: in development.

## Docs

- [docs/guide.md](docs/guide.md) - how to install it, choose and show an avatar, drive it with audio and add visemes
- [packages/sdk/README.md](packages/sdk/README.md) - API reference: entry points, options, events and browser support
- [docs/architecture.md](docs/architecture.md) - how it works inside, for contributors

## Layout

- `packages/sdk` - the SDK (`live-avatar-sdk`)
- `packages/avatars` - the built-in avatar pack (`live-avatar-avatars`): ready-made avatars and their manifests
- `apps/studio` - Live Avatar Studio (`pnpm --filter live-avatar-studio dev`): browse the built-in avatars, preview one and copy its code

## Develop

```sh
pnpm install
pnpm build       # build the SDK
pnpm test        # unit tests
pnpm test:all    # unit and browser tests with coverage
```
