import type { VisemeEvent } from "../types.js";

export const mergeConsecutive = (events: readonly VisemeEvent[]): readonly VisemeEvent[] =>
  events.filter((event, i) => i === 0 || event.viseme !== events[i - 1]!.viseme);
