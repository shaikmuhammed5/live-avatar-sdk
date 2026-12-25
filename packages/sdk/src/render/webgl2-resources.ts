import { AvatarError } from "../core/errors.js";
import type { AvatarBundle } from "../core/bundle.js";
import type { Rig } from "../face/rig.js";
import { LEFT_EYE, RIGHT_EYE, type EyeIndices } from "../face/indices.js";
import { ATTR_POS, ATTR_UV, SHAPE_FS, SHAPE_VS, TEXTURE_FS, TEXTURE_VS } from "./shaders.js";
import { createSurface, releaseSurface, surfaceContext } from "./surface.js";
import { RIM_VERTS_PER_POINT } from "./rim-mesh.js";

const FLOAT_BYTES = 4;
const SHAPE_UNIFORMS = ["u_size", "u_mode", "u_colorA", "u_colorB", "u_geom", "u_basis", "u_alpha"] as const;

export type Gl = WebGL2RenderingContext;
export type Loc = WebGLUniformLocation | null;

export interface Program {
  readonly program: WebGLProgram;
  readonly loc: Readonly<Record<string, Loc>>;
}

/** Vertex capacities of the per-frame shape buffer: two eye loops (pos + uv), then the mouth region (pos only). */
export interface Layout {
  readonly eyeVerts: number;
  readonly loopVerts: number;
  readonly rimVerts: number;
  readonly mouthFloat: number;
  readonly floats: number;
}

export interface Gpu {
  readonly tex: Program;
  readonly shape: Program;
  readonly texture: WebGLTexture;
  readonly buffers: readonly WebGLBuffer[];
  readonly quadVao: WebGLVertexArrayObject;
  readonly meshVao: WebGLVertexArrayObject;
  readonly eyeVao: WebGLVertexArrayObject;
  readonly mouthVao: WebGLVertexArrayObject;
  readonly meshBuffer: WebGLBuffer;
  readonly shapeBuffer: WebGLBuffer;
  readonly indexCount: number;
}

const eyeLoopLength = (eye: EyeIndices): number => eye.upper.length + eye.lower.length + 2;

export function layoutFor(rig: Rig): Layout {
  const eyeVerts = Math.max(eyeLoopLength(RIGHT_EYE), eyeLoopLength(LEFT_EYE));
  const loopVerts = rig.innerUpper.length + rig.innerLower.length;
  const rimVerts = RIM_VERTS_PER_POINT * loopVerts;
  const mouthFloat = 2 * eyeVerts * 4;
  const floats = mouthFloat + (loopVerts + rimVerts) * 2;
  return { eyeVerts, loopVerts, rimVerts, mouthFloat, floats };
}

function compileShader(gl: Gl, type: GLenum, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new AvatarError("NO_RENDERER", "WebGL2 shader creation failed");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const log = gl.getShaderInfoLog(shader) ?? "";
  gl.deleteShader(shader);
  throw new AvatarError("NO_RENDERER", `WebGL2 shader compile failed: ${log}`);
}

function createProgram(gl: Gl, vs: string, fs: string, names: readonly string[]): Program {
  const program = gl.createProgram();
  const shaders = [compileShader(gl, gl.VERTEX_SHADER, vs), compileShader(gl, gl.FRAGMENT_SHADER, fs)];
  shaders.forEach((shader) => gl.attachShader(program, shader));
  gl.linkProgram(program);
  shaders.forEach((shader) => gl.deleteShader(shader));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "";
    gl.deleteProgram(program);
    throw new AvatarError("NO_RENDERER", `WebGL2 program link failed: ${log}`);
  }
  return { program, loc: Object.freeze(Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]))) };
}

/**
 * Uploads the portrait premultiplied. WebGL ignores UNPACK_PREMULTIPLY_ALPHA for ImageBitmap sources, and bundles decode
 * with premultiplyAlpha "none", so the bitmap goes through a 2D surface (which honours the flag) first. Without one, init
 * fails (NO_RENDERER) so the caller falls back to Canvas 2D, rather than upload a blank or haloed texture.
 */
function uploadTexture(gl: Gl, image: ImageBitmap): WebGLTexture {
  const copy = createSurface(image.width, image.height);
  const ctx = copy && surfaceContext(copy);
  if (!copy || !ctx) throw new AvatarError("NO_RENDERER", "WebGL2 texture upload needs a 2D canvas");
  ctx.drawImage(image, 0, 0);
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, copy);
  releaseSurface(copy);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function makeBuffer(gl: Gl, target: GLenum, data: AllowSharedBufferSource | number, usage: GLenum): WebGLBuffer {
  const buffer = gl.createBuffer();
  gl.bindBuffer(target, buffer);
  if (typeof data === "number") gl.bufferData(target, data, usage);
  else gl.bufferData(target, data, usage);
  return buffer;
}

function pointer(gl: Gl, buffer: WebGLBuffer, loc: number, stride: number, offset: number): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, stride, offset);
}

function makeVao(gl: Gl, setup: () => void): WebGLVertexArrayObject {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  setup();
  gl.bindVertexArray(null);
  return vao;
}

function createPrograms(gl: Gl, size: number): readonly [Program, Program] {
  const tex = createProgram(gl, TEXTURE_VS, TEXTURE_FS, ["u_size", "u_tex"]);
  const shape = createProgram(gl, SHAPE_VS, SHAPE_FS, SHAPE_UNIFORMS);
  gl.useProgram(shape.program);
  gl.uniform1f(shape.loc.u_size ?? null, size);
  gl.useProgram(tex.program);
  gl.uniform1f(tex.loc.u_size ?? null, size);
  gl.uniform1i(tex.loc.u_tex ?? null, 0);
  return [tex, shape];
}

export function createGpu(gl: Gl, bundle: AvatarBundle, rig: Rig, layout: Layout): Gpu {
  const size = bundle.manifest.size;
  const [tex, shape] = createPrograms(gl, size);
  const texture = uploadTexture(gl, bundle.image);
  const { ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER, STATIC_DRAW, DYNAMIC_DRAW } = gl;
  const quad = makeBuffer(gl, ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, size, 0, 1, 0, 0, size, 0, 1, size, size, 1, 1]), STATIC_DRAW);
  const uv = makeBuffer(gl, ARRAY_BUFFER, rig.uvs, STATIC_DRAW);
  const meshBuffer = makeBuffer(gl, ARRAY_BUFFER, rig.positions, DYNAMIC_DRAW);
  const shapeBuffer = makeBuffer(gl, ARRAY_BUFFER, layout.floats * FLOAT_BYTES, DYNAMIC_DRAW);
  let index: WebGLBuffer | null = null;
  const quadVao = makeVao(gl, () => {
    pointer(gl, quad, ATTR_POS, 16, 0);
    pointer(gl, quad, ATTR_UV, 16, 8);
  });
  const meshVao = makeVao(gl, () => {
    pointer(gl, meshBuffer, ATTR_POS, 8, 0);
    pointer(gl, uv, ATTR_UV, 8, 0);
    index = makeBuffer(gl, ELEMENT_ARRAY_BUFFER, rig.indices, STATIC_DRAW);
  });
  const eyeVao = makeVao(gl, () => {
    pointer(gl, shapeBuffer, ATTR_POS, 16, 0);
    pointer(gl, shapeBuffer, ATTR_UV, 16, 8);
  });
  const mouthVao = makeVao(gl, () => pointer(gl, shapeBuffer, ATTR_POS, 8, layout.mouthFloat * FLOAT_BYTES));
  const buffers = [quad, uv, meshBuffer, shapeBuffer, ...(index ? [index] : [])];
  return { tex, shape, texture, buffers, quadVao, meshVao, eyeVao, mouthVao, meshBuffer, shapeBuffer, indexCount: rig.indices.length };
}

export function deleteGpu(gl: Gl, g: Gpu): void {
  [g.quadVao, g.meshVao, g.eyeVao, g.mouthVao].forEach((vao) => gl.deleteVertexArray(vao));
  g.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
  gl.deleteTexture(g.texture);
  gl.deleteProgram(g.tex.program);
  gl.deleteProgram(g.shape.program);
}
