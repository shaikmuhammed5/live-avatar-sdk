/** Attribute locations shared by both programs. */
export const ATTR_POS = 0;
export const ATTR_UV = 1;

export const SHAPE_MODE_SOLID = 0;
export const SHAPE_MODE_CAVITY = 1;
export const SHAPE_MODE_SOFT = 2;

const TO_CLIP = `
uniform float u_size;
vec4 toClip(vec2 p) {
  vec2 ndc = p / u_size * 2.0 - 1.0;
  return vec4(ndc.x, -ndc.y, 0.0, 1.0);
}`;

/** Textured geometry in rig px (backdrop quad, face mesh, eye overlays); uv is image space, y down. */
export const TEXTURE_VS = `#version 300 es
layout(location = ${ATTR_POS}) in vec2 a_pos;
layout(location = ${ATTR_UV}) in vec2 a_uv;
${TO_CLIP}
out vec2 v_uv;
void main() {
  gl_Position = toClip(a_pos);
  v_uv = a_uv;
}`;

export const TEXTURE_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 o_color;
void main() {
  if (any(lessThan(v_uv, vec2(0.0))) || any(greaterThan(v_uv, vec2(1.0)))) discard;
  o_color = texture(u_tex, v_uv);
}`;

/** Untextured mouth geometry; fragment colour derives from the rig-px position. */
export const SHAPE_VS = `#version 300 es
layout(location = ${ATTR_POS}) in vec2 a_pos;
${TO_CLIP}
out vec2 v_pos;
void main() {
  gl_Position = toClip(a_pos);
  v_pos = a_pos;
}`;

/** Cavity: radial blend over the loop box (u_geom = centre, half extents). Soft: rotated ellipse (u_geom = centre, radii; u_basis = cos, sin, core). */
export const SHAPE_FS = `#version 300 es
precision highp float;
uniform int u_mode;
uniform vec3 u_colorA;
uniform vec3 u_colorB;
uniform vec4 u_geom;
uniform vec3 u_basis;
uniform float u_alpha;
in vec2 v_pos;
out vec4 o_color;
void main() {
  vec3 col = u_colorA;
  float a = u_alpha;
  if (u_mode == ${SHAPE_MODE_CAVITY}) {
    float t = clamp(length((v_pos - u_geom.xy) / u_geom.zw), 0.0, 1.0);
    col = mix(u_colorA, u_colorB, t);
  } else if (u_mode == ${SHAPE_MODE_SOFT}) {
    vec2 p = v_pos - u_geom.xy;
    vec2 q = vec2(dot(p, u_basis.xy), dot(p, vec2(-u_basis.y, u_basis.x))) / max(u_geom.zw, vec2(1e-4));
    float d = length(q);
    float core = u_basis.z;
    col = mix(u_colorA, u_colorB, clamp(d / max(core, 1e-4), 0.0, 1.0));
    a *= 1.0 - clamp((d - core) / max(1.0 - core, 1e-4), 0.0, 1.0);
  }
  o_color = vec4(col * a, a);
}`;
