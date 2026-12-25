import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AvatarError } from "../core/errors";

const mocks = vi.hoisted(() => ({
  forVisionTasks: vi.fn(),
  createFromOptions: vi.fn(),
  detect: vi.fn(),
}));

vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: mocks.forVisionTasks },
  FaceLandmarker: { createFromOptions: mocks.createFromOptions },
}));

import { detectFaces, TASKS_VISION_VERSION } from "./detect";

const img = { width: 10, height: 10 } as unknown as ImageBitmap;
const face = Array.from({ length: 478 }, (_, i) => ({ x: i / 1000, y: 1 - i / 1000, z: 9 }));

beforeEach(() => {
  mocks.forVisionTasks.mockReset().mockResolvedValue({ fileset: true });
  mocks.detect.mockReset().mockReturnValue({ faceLandmarks: [face, face] });
  mocks.createFromOptions.mockReset().mockResolvedValue({ detect: mocks.detect });
});

describe("detectFaces", () => {
  it("flattens each face to 956 normalised x,y floats and drops z", async () => {
    const faces = await detectFaces(img, { wasmBase: "https://x.test/flatten" });
    expect(faces).toHaveLength(2);
    expect(faces[0]).toBeInstanceOf(Float32Array);
    expect(faces[0]?.length).toBe(956);
    expect(faces[0]?.[2]).toBeCloseTo(0.001);
    expect(faces[0]?.[3]).toBeCloseTo(0.999);
  });

  it("configures IMAGE mode, two faces and no blendshapes", async () => {
    await detectFaces(img, { wasmBase: "https://x.test/config", modelUrl: "https://x.test/m.task" });
    expect(mocks.forVisionTasks).toHaveBeenCalledWith("https://x.test/config");
    expect(mocks.createFromOptions).toHaveBeenCalledWith(
      { fileset: true },
      expect.objectContaining({
        baseOptions: { modelAssetPath: "https://x.test/m.task" },
        runningMode: "IMAGE",
        numFaces: 2,
        outputFaceBlendshapes: false,
      }),
    );
  });

  it("uses the pinned jsdelivr wasm path by default", async () => {
    await detectFaces(img, { modelUrl: "https://x.test/default-wasm.task" });
    expect(mocks.forVisionTasks).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/cdn\.jsdelivr\.net\/npm\/@mediapipe\/tasks-vision@\d+\.\d+\.\d+\/wasm$/));
  });

  it("caches the landmarker per wasmBase and modelUrl", async () => {
    const opts = { wasmBase: "https://x.test/cache", modelUrl: "https://x.test/cache.task" };
    await detectFaces(img, opts);
    await detectFaces(img, opts);
    await detectFaces(img, { ...opts, modelUrl: "https://x.test/other.task" });
    expect(mocks.createFromOptions).toHaveBeenCalledTimes(2);
  });

  it("wraps a load failure as DETECTION_FAILED and allows a retry", async () => {
    const opts = { wasmBase: "https://x.test/retry" };
    const cause = new Error("offline");
    mocks.createFromOptions.mockRejectedValueOnce(cause);
    const error = await detectFaces(img, opts).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AvatarError);
    expect((error as AvatarError).code).toBe("DETECTION_FAILED");
    expect((error as AvatarError).cause).toBe(cause);
    await expect(detectFaces(img, opts)).resolves.toHaveLength(2);
  });

  it("wraps a run failure as DETECTION_FAILED", async () => {
    mocks.detect.mockImplementation(() => {
      throw new Error("boom");
    });
    const error = await detectFaces(img, { wasmBase: "https://x.test/run" }).catch((e: unknown) => e);
    expect((error as AvatarError).code).toBe("DETECTION_FAILED");
  });
});

describe("TASKS_VISION_VERSION", () => {
  it("equals the installed @mediapipe/tasks-vision version and the exact devDependency pin", () => {
    const read = (url: string): { version?: string; devDependencies?: Record<string, string> } =>
      JSON.parse(readFileSync(new URL(url, import.meta.url), "utf8"));
    const installed = read("../../node_modules/@mediapipe/tasks-vision/package.json");
    const own = read("../../package.json");
    expect(TASKS_VISION_VERSION).toBe(installed.version);
    expect(own.devDependencies?.["@mediapipe/tasks-vision"]).toBe(TASKS_VISION_VERSION);
  });
});
