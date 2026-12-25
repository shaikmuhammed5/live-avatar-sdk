/** "real": photoreal portraits; "stylized": the semi-realistic 3D characters. */
export const CATEGORIES = Object.freeze(["real", "stylized"]);

export function categoryOf(id, stylizedIds) {
  return stylizedIds.has(id) ? "stylized" : "real";
}
