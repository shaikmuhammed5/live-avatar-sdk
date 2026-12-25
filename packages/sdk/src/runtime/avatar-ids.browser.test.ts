import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { encodeLandmarks } from "../core/landmarks-codec";
import { fixtureLandmarks, fixtureTexture } from "../testing/fixture";
import { createAvatar, type LiveAvatar } from "./avatar";

const SIZE = 640;
const avatars: LiveAvatar[] = [];
const containers: HTMLElement[] = [];
let imageBlob: Blob;

const manifestJson = (): string =>
  JSON.stringify({
    format: "live-avatar",
    version: 1,
    name: "Fixture",
    image: "portrait.png",
    size: SIZE,
    style: "photo",
    landmarks: encodeLandmarks(fixtureLandmarks()),
    colors: { lip: "#b04a5a", eye: "#2a1c14" },
    teethVisible: false,
  });

function recordingFetch(): { readonly stub: typeof fetch; readonly requested: string[] } {
  const requested: string[] = [];
  const stub = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith(".json")) return new Response(manifestJson());
    if (url.endsWith("/portrait.png")) return new Response(imageBlob);
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
  return { stub, requested };
}

function makeContainer(): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  containers.push(el);
  return el;
}

const pageUrl = (path: string): string => new URL(path, location.href).href;

beforeAll(async () => {
  imageBlob = await fixtureTexture(SIZE).convertToBlob({ type: "image/png" });
});

afterEach(() => {
  avatars.splice(0).forEach((a) => a.destroy());
  containers.splice(0).forEach((c) => c.remove());
});

describe("createAvatar with avatar ids", () => {
  it("loads an id from avatarBase and reuses it for swaps", async () => {
    const { stub, requested } = recordingFetch();
    const avatar = await createAvatar({ container: makeContainer(), avatar: "eu-f-1", size: 200, renderer: "canvas2d", fetch: stub, avatarBase: "/p/" });
    avatars.push(avatar);
    expect(requested[0]).toBe(pageUrl("/p/realistic/eu-f-1/avatar.json"));
    await avatar.swapAvatar("eu-m-2", { crossfadeMs: 0 });
    expect(requested).toContain(pageUrl("/p/realistic/eu-m-2/avatar.json"));
    expect(requested).toContain(pageUrl("/p/realistic/eu-m-2/portrait.png"));
  });

  it("still swaps to a manifest URL string", async () => {
    const { stub, requested } = recordingFetch();
    const avatar = await createAvatar({ container: makeContainer(), avatar: "eu-f-1", size: 200, renderer: "canvas2d", fetch: stub, avatarBase: "/p/" });
    avatars.push(avatar);
    await avatar.swapAvatar("https://cdn.test/custom/avatar.json", { crossfadeMs: 0 });
    expect(requested.slice(-2)).toEqual(["https://cdn.test/custom/avatar.json", "https://cdn.test/custom/portrait.png"]);
  });

  it("uses the default CDN when avatarBase is omitted", async () => {
    const { stub, requested } = recordingFetch();
    const avatar = await createAvatar({ container: makeContainer(), avatar: "sa-m-3", size: 200, renderer: "canvas2d", fetch: stub });
    avatars.push(avatar);
    expect(requested[0]).toBe("https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/realistic/sa-m-3/avatar.json");
  });

  it("rejects an unknown id with INVALID_INPUT and adds nothing to the container", async () => {
    const { stub, requested } = recordingFetch();
    const container = makeContainer();
    await expect(createAvatar({ container, avatar: "eu-f-99", fetch: stub })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(requested).toEqual([]);
    expect(container.childElementCount).toBe(0);
  });

  it("a swap to an unknown id rejects with INVALID_INPUT", async () => {
    const { stub } = recordingFetch();
    const avatar = await createAvatar({ container: makeContainer(), avatar: "eu-f-1", size: 200, renderer: "canvas2d", fetch: stub });
    avatars.push(avatar);
    avatar.on("error", () => undefined);
    await expect(avatar.swapAvatar("eu-f-99")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
