# live-avatar-avatars

Ready-made avatar pack for [`live-avatar-sdk`](https://github.com/shaikmuhammed5/live-avatar-sdk/blob/main/packages/sdk/README.md). It holds the portraits of the SDK's built-in catalog, each with its manifest, ready to load by id.

## What is in it

- `realistic/<id>/avatar.json` and `realistic/<id>/avatar.webp`: one folder per avatar.
- `realistic/<id>/thumb.webp`: a 256px preview of the portrait for pickers and lists.
- `catalog.json`: the index of every avatar, with its region, gender and variant.

## Ids

An id is `{region}-{gender}-{n}`:

- `region` is one of `af` (Africa), `as` (Asia), `eu` (Europe), `na` (North America), `oc` (Oceania) or `sa` (South America).
- `gender` is `f` or `m`.
- `n` is the variant number, starting at 1.

For example `eu-m-3` is Europe Male 3. Not every region has avatars in every release; `catalog.json` is the source of truth. Each catalog entry also has a `category`: `stylized` for the ids listed in `source/stylized.json`, `real` for everything else.

## CDN URLs

The pack is published to npm, so any npm CDN can serve it. The SDK uses jsDelivr by default and pins the pack version it was built against:

```
https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/realistic/<id>/avatar.json
```

## Self-hosting

Copy the `realistic/` folder into your static files, then point the SDK at its parent folder with `avatarBase`:

```
public/
  avatars/
    realistic/
      as-f-1/
        avatar.json
        avatar.webp
      ...
```

With `avatarBase: "/avatars"`, the SDK loads `/avatars/realistic/as-f-1/avatar.json`. The manifest and its image must be served from the same place. If they live on another origin, that host must send CORS headers.

## Rebuilding the pack

`pnpm --filter live-avatar-avatars build-pack` regenerates `realistic/` and `catalog.json` from the source portraits (lossless WebP in `source/realistic/`). `pnpm --filter live-avatar-avatars build-thumbs` only rewrites the thumbnails of an already-built pack. The build rejects a portrait whose torso ends more than 14px above the bottom of the 640 crop (the body would float), or whose shoulder is cut by a straight vertical edge 15px or more inside the frame (the source photo's border); frame source portraits loosely, with the shoulders fully in frame and the body running off the bottom edge. After changing the catalog or the pack version, run `pnpm --filter live-avatar-sdk gen:catalog` so the SDK's id list stays in sync.
