import { describe, expect, it, vi } from "vitest";
import { loadAvatar } from "./bundle";
import { LANDMARK_FLOATS, encodeLandmarks } from "./landmarks-codec";

async function pngDataUrl(size: number): Promise<string> {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#336699";
  ctx.fillRect(0, 0, size, size);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:image/png;base64,${btoa(binary)}`;
}

function manifestWith(image: string): Record<string, unknown> {
  return {
    format: "live-avatar",
    version: 1,
    name: "Fixture",
    image,
    size: 640,
    style: "photo",
    landmarks: encodeLandmarks(new Float32Array(LANDMARK_FLOATS).fill(0.5)),
    colors: { lip: "#aa3355", eye: "#112233" },
    teethVisible: false,
  };
}

describe("loadAvatar", () => {
  it("loads a data-url image from a manifest object", async () => {
    const bundle = await loadAvatar(manifestWith(await pngDataUrl(640)) as never);
    expect(bundle.image.width).toBe(640);
    expect(bundle.landmarks.length).toBe(LANDMARK_FLOATS);
    expect(Object.isFrozen(bundle)).toBe(true);
    expect(Object.isFrozen(bundle.manifest)).toBe(true);
  });

  it("loads relative image next to manifest", async () => {
    const dataUrl = await pngDataUrl(640);
    const imageBlob = await (await fetch(dataUrl)).blob();
    const requested: string[] = [];
    const stub = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url === "https://cdn.test/avatars/a/avatar.json") {
        return new Response(JSON.stringify(manifestWith("portrait.png")), {
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "https://cdn.test/avatars/a/portrait.png") return new Response(imageBlob);
      return new Response("nope", { status: 404 });
    }) as typeof fetch;

    const bundle = await loadAvatar("https://cdn.test/avatars/a/avatar.json", { fetch: stub });
    expect(bundle.image.width).toBe(640);
    expect(bundle.landmarks.length).toBe(956);
    expect(requested).toEqual([
      "https://cdn.test/avatars/a/avatar.json",
      "https://cdn.test/avatars/a/portrait.png",
    ]);
  });

  it("resolves a relative image against opts.baseUrl for a manifest object", async () => {
    const imageBlob = await (await fetch(await pngDataUrl(640))).blob();
    const requested: string[] = [];
    const stub = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response(imageBlob);
    }) as typeof fetch;
    await loadAvatar(manifestWith("p.png") as never, {
      baseUrl: "https://cdn.test/x/",
      fetch: stub,
    });
    expect(requested).toEqual(["https://cdn.test/x/p.png"]);
  });

  it("image 404 throws IMAGE_LOAD_FAILED", async () => {
    const stub = (async () => new Response("nope", { status: 404 })) as typeof fetch;
    await expect(
      loadAvatar(manifestWith("missing.png") as never, { baseUrl: "https://cdn.test/", fetch: stub }),
    ).rejects.toMatchObject({ code: "IMAGE_LOAD_FAILED" });
  });

  it("image fetch network error throws IMAGE_LOAD_FAILED", async () => {
    const stub = (async () => {
      throw new TypeError("network down");
    }) as typeof fetch;
    await expect(
      loadAvatar(manifestWith("p.png") as never, { baseUrl: "https://cdn.test/", fetch: stub }),
    ).rejects.toMatchObject({ code: "IMAGE_LOAD_FAILED" });
  });

  it("undecodable image bytes throw IMAGE_LOAD_FAILED", async () => {
    const stub = (async () => new Response(new Blob(["not an image"]))) as typeof fetch;
    await expect(
      loadAvatar(manifestWith("p.png") as never, { baseUrl: "https://cdn.test/", fetch: stub }),
    ).rejects.toMatchObject({ code: "IMAGE_LOAD_FAILED" });
  });

  it("an image whose dimensions differ from manifest.size throws INVALID_MANIFEST and closes the bitmap", async () => {
    const close = vi.spyOn(ImageBitmap.prototype, "close");
    for (const size of [320, 641]) {
      const blob = await (await fetch(await pngDataUrl(size))).blob();
      const stub = (async () => new Response(blob)) as typeof fetch;
      await expect(
        loadAvatar(manifestWith("p.png") as never, { baseUrl: "https://cdn.test/", fetch: stub }),
      ).rejects.toMatchObject({ code: "INVALID_MANIFEST" });
    }
    expect(close).toHaveBeenCalledTimes(2);
    close.mockRestore();
  });

  it("manifest 404 throws INVALID_MANIFEST", async () => {
    const stub = (async () => new Response("nope", { status: 404 })) as typeof fetch;
    await expect(loadAvatar("https://cdn.test/a.json", { fetch: stub })).rejects.toMatchObject({
      code: "INVALID_MANIFEST",
    });
  });

  it("manifest with invalid JSON throws INVALID_MANIFEST", async () => {
    const stub = (async () => new Response("{not json")) as typeof fetch;
    await expect(loadAvatar("https://cdn.test/a.json", { fetch: stub })).rejects.toMatchObject({
      code: "INVALID_MANIFEST",
    });
  });

  describe("by avatar id", () => {
    const CDN = "https://cdn.jsdelivr.net/npm/live-avatar-avatars@0.2.0/";

    async function recordingFetch(): Promise<{ readonly stub: typeof fetch; readonly requested: string[] }> {
      const imageBlob = await (await fetch(await pngDataUrl(640))).blob();
      const requested: string[] = [];
      const stub = (async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.endsWith("/avatar.json")) return new Response(JSON.stringify(manifestWith("portrait.png")));
        if (url.endsWith("/portrait.png")) return new Response(imageBlob);
        return new Response("nope", { status: 404 });
      }) as typeof fetch;
      return { stub, requested };
    }

    it("loads a built-in id from the default CDN, then the image next to it", async () => {
      const { stub, requested } = await recordingFetch();
      const bundle = await loadAvatar("as-f-1", { fetch: stub });
      expect(bundle.image.width).toBe(640);
      expect(requested).toEqual([`${CDN}realistic/as-f-1/avatar.json`, `${CDN}realistic/as-f-1/portrait.png`]);
    });

    it("loads a built-in id from a custom avatarBase resolved against the page", async () => {
      const { stub, requested } = await recordingFetch();
      await loadAvatar("as-f-1", { fetch: stub, avatarBase: "/packs/" });
      expect(requested[0]).toBe(new URL("/packs/realistic/as-f-1/avatar.json", location.href).href);
      expect(requested[0]?.endsWith("/packs/realistic/as-f-1/avatar.json")).toBe(true);
    });

    it("resolves a relative avatarBase against opts.baseUrl", async () => {
      const { stub, requested } = await recordingFetch();
      await loadAvatar("as-f-1", { fetch: stub, avatarBase: "packs", baseUrl: "https://app.test/site/" });
      expect(requested[0]).toBe("https://app.test/site/packs/realistic/as-f-1/avatar.json");
    });

    it("rejects an unknown id with INVALID_INPUT and never fetches", async () => {
      const { stub, requested } = await recordingFetch();
      const failure = loadAvatar("as-f-99", { fetch: stub });
      await expect(failure).rejects.toMatchObject({ name: "AvatarError", code: "INVALID_INPUT" });
      await expect(failure).rejects.toThrow(/as-f-99/);
      expect(requested).toEqual([]);
    });

    it("rejects an empty avatarBase with INVALID_INPUT", async () => {
      const { stub, requested } = await recordingFetch();
      await expect(loadAvatar("as-f-1", { fetch: stub, avatarBase: " " })).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(requested).toEqual([]);
    });

    it("still resolves a non-id string as a URL against the base", async () => {
      const { stub, requested } = await recordingFetch();
      await loadAvatar("fixtures/as-f-1/avatar.json", { fetch: stub, avatarBase: "/ignored/" });
      expect(requested[0]).toBe(new URL("fixtures/as-f-1/avatar.json", location.href).href);
    });
  });
});
