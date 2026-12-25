export const REGIONS = Object.freeze({
  af: "Africa",
  as: "Asia",
  eu: "Europe",
  na: "North America",
  oc: "Oceania",
  sa: "South America",
});

const GENDERS = Object.freeze({ f: "female", m: "male" });
const ID_PATTERN = /^([a-z]{2})-(f|m)-([1-9]\d*)$/;
const collator = new Intl.Collator("en", { numeric: true });

export const compareIds = (a, b) => collator.compare(a, b);

export function parseId(id) {
  const match = ID_PATTERN.exec(id);
  if (!match || !(match[1] in REGIONS)) throw new Error(`unexpected portrait id: ${id}`);
  const [, region, g, variant] = match;
  return { id, region, gender: GENDERS[g], variant: Number(variant), manifest: `realistic/${id}/avatar.json` };
}

export function displayName(id) {
  const { region, gender, variant } = parseId(id);
  return `${REGIONS[region]} ${gender === "female" ? "Female" : "Male"} ${variant}`;
}
