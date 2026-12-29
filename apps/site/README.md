# live-avatar-sdk website

A static site with no runtime dependencies. `scripts/build.mjs` turns `pages/` into plain HTML in `dist/`, and copies in the built SDK and the avatar pack.

```sh
pnpm --filter live-avatar-sdk build   # once, the site uses the SDK's dist
pnpm --filter live-avatar-site build
pnpm --filter live-avatar-site test
pnpm --filter live-avatar-site og     # after changing a page heading
```

- **Address:** set `SITE_URL` (for example `https://example.com`) to fill canonical links, the sitemap and share tags. On Vercel the production address is used when `SITE_URL` is missing.
- **New page:** add `pages/<path>.html` with its JSON header, list the path in `PAGE_ORDER` in `scripts/config.mjs`, add a face in `scripts/og.mjs`, then run `og` and `test`.
- **Dates:** change `updated` in a page's header only when its content changes. It feeds the sitemap.
