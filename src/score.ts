import type { Circuit, Part } from "./circuit.ts";
import { EXAMPLES, randomDrawing, randomWear, sloppy } from "./drawings.ts";
import { Finder, faults, symptomOf } from "./find.ts";
import { dice, raster, type Sheet, tilted, type Wear } from "./sheet.ts";
import { joined, trace } from "./trace.ts";

/** Paper on a scanner is never straight, so the parts move with it. */
export function turned(sheet: Sheet, tilt: number): Part[] {
  return sheet.parts.map((part) => {
    const [x, y, w, h] = part.box;
    const [cx, cy] = tilted([x + w / 2, y + h / 2], sheet, tilt);
    return { ...part, ends: part.ends.map((e) => tilted(e, sheet, tilt)), box: [cx - w / 2, cy - h / 2, w, h] };
  });
}

/** Scans a drawing, follows its wires again, and compares what is joined to what. */
export function follow(sheet: Sheet, wear: Wear, parts: Part[]) {
  const picture = raster(sheet, wear);
  const read = trace(picture, parts);
  const truth = joined(sheet);
  const got = joined(read);
  return { picture, read, total: truth.size, right: [...truth].filter((net) => got.has(net)).length, extra: [...got].filter((net) => !truth.has(net)).length };
}

export type WireScore = { drawings: number; perfect: number; connections: number; right: number; wrong: number };
/** These seeds were not looked at while the wire follower was being made. */
export const FRESH = 10_000;
export function scoreWires(from: number, count: number): WireScore {
  const score: WireScore = { drawings: count, perfect: 0, connections: 0, right: 0, wrong: 0 };
  for (let seed = from; seed < from + count; seed++) {
    const sheet = randomDrawing(seed);
    const wear = randomWear(seed);
    const roll = dice(seed + 9e5);
    const { total, right, extra } = follow(
      sheet,
      wear,
      turned(sheet, wear.tilt).map((part) => sloppy(part, roll, 3)),
    );
    score.connections += total;
    score.right += right;
    score.wrong += extra;
    if (right === total && !extra) score.perfect++;
  }
  return score;
}

export type FaultScore = { id: string; load: string; faults: number; found: number; checks: number; most: number; left: number };
/** Hides every possible fault, one at a time, and lets the fault finder look for it. */
export function scoreFaults(circuit: Circuit, id: string, load: Part): FaultScore {
  const finders = new Map<string, Finder>();
  const score: FaultScore = { id, load: load.label, faults: 0, found: 0, checks: 0, most: 0, left: 0 };
  for (const fault of faults(circuit)) {
    const symptom = symptomOf(circuit, load, fault);
    if (!symptom) continue;
    const first = finders.get(symptom) ?? new Finder(circuit, load, symptom);
    finders.set(symptom, first);
    const all = first.suspects;
    first.checks.length = 0;
    const answers = all.find((s) => s.suspect.id === fault.id && s.suspect.fault === fault.fault)?.sim;
    for (let check = first.next(); check && answers; check = first.next()) first.answer(check, first.truth(check, answers));
    score.faults++;
    score.checks += first.checks.length;
    score.most = Math.max(score.most, first.checks.length);
    score.left += first.suspects.length;
    if (first.suspects.some((s) => s.suspect.id === fault.id && s.suspect.fault === fault.fault)) score.found++;
    first.suspects = all;
  }
  return score;
}

export { EXAMPLES };
