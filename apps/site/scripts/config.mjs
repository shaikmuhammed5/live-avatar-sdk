const LOCAL_URL = "http://localhost:5320";

/** The public address used in canonical links, the sitemap and share tags. Set SITE_URL once a domain is chosen. */
export function siteUrl(env = process.env) {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = (env.SITE_URL || (host && `https://${host}`) || LOCAL_URL).replace(/\/+$/, "");
  if (!/^https?:\/\/[^/]+/.test(url)) throw new Error(`SITE_URL must start with https://, got "${url}"`);
  return url;
}

export const SITE = Object.freeze({
  name: "live-avatar-sdk",
  tagline: "Open-source talking avatars that run in the browser",
  repo: "https://github.com/shaikmuhammed5/live-avatar-sdk",
  npm: "https://www.npmjs.com/package/live-avatar-sdk",
  npmAvatars: "https://www.npmjs.com/package/live-avatar-avatars",
  license: "https://opensource.org/license/mit",
  author: { name: "shaikmuhammed5", url: "https://github.com/shaikmuhammed5" },
});

/** Every page, in the order it appears in the sitemap and llms.txt. */
export const PAGE_ORDER = Object.freeze([
  "", "avatars/", "docs/", "guides/", "guides/react-talking-avatar/", "guides/elevenlabs-lip-sync/",
  "guides/openai-voice-avatar/", "guides/streaming-vs-client-side-avatars/", "404",
]);
