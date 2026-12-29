import { type Circuit, connect, isHand, isLoad, type Part, type Point } from "./circuit.ts";
import { type Fault, Sim } from "./sim.ts";
import { called, capital } from "./why.ts";

/** Buttons to press, in order. Buttons spring back; switches stay. */
export type Recipe = { part: Part; label: string }[];
export type Symptom = "no-start" | "no-hold" | "no-stop" | "always-on";
export const SYMPTOM: Record<Symptom, string> = {
  "no-start": "It doesn't start",
  "no-hold": "It stops when I let go",
  "no-stop": "It doesn't stop",
  "always-on": "It starts by itself",
};
export type Suspect = { id: string; fault: Fault; part?: Part; wire?: string };
export type Check = { kind: "see"; part: Part } | { kind: "measure"; node: number; part: Part; end: number; volts: number };

const HOLD = 0.4;
const hands = (circuit: Circuit) => circuit.parts.filter((p, i, all) => isHand(p.kind) && all.findIndex((q) => isHand(q.kind) && q.label === p.label) === i);
const slowest = (circuit: Circuit) => Math.max(0, ...circuit.parts.filter((p) => p.kind === "timer").map((p) => p.seconds ?? 3));

/** Presses a button, or flips a switch, and lets the relays settle. */
function use(sim: Sim, { part, label }: Recipe[number], letGo: boolean, wait: number) {
  if (sim.held.has(label)) sim.held.delete(label);
  else sim.held.add(label);
  sim.solve();
  sim.run(HOLD);
  if (letGo && part.kind.startsWith("button")) {
    sim.held.delete(label);
    sim.solve();
    sim.run(HOLD);
  }
  sim.run(wait);
}

/** The shortest list of things to press that makes a load work (or stop working) on a healthy circuit. */
export function howTo(circuit: Circuit, load: Part, goal = true, before: Recipe = []): Recipe | null {
  const wait = slowest(circuit) + 0.2;
  const start = new Sim(circuit);
  start.run(HOLD + wait);
  for (const step of before) use(start, step, true, wait);
  if (start.working.has(load.id) === goal) return [];
  let states: { sim: Sim; steps: Recipe }[] = [{ sim: start, steps: [] }];
  const seen = new Set<string>();
  const options = hands(circuit);
  for (let depth = 0; depth < 4; depth++) {
    const next: typeof states = [];
    for (const { sim, steps } of states) {
      for (const part of options) {
        const step = { part, label: part.label };
        const pressed = sim.copy();
        use(pressed, step, false, wait);
        if (pressed.working.has(load.id) === goal && !pressed.trouble) return [...steps, step];
        const twin = sim.copy();
        use(twin, step, true, wait);
        const key = [...twin.on, "|", ...twin.held].sort().join();
        if (seen.has(key) || twin.trouble) continue;
        seen.add(key);
        next.push({ sim: twin, steps: [...steps, step] });
      }
    }
    states = next.slice(0, 60);
  }
  return null;
}

/** Plays a recipe on a circuit that may have a fault, and stops in the state where the symptom shows. */
function play(circuit: Circuit, fault: Suspect | null, symptom: Symptom, start: Recipe, stop: Recipe): Sim {
  const sim = new Sim(circuit);
  const wait = slowest(circuit) + 0.2;
  if (fault) sim.faults.set(fault.id, fault.fault);
  sim.solve();
  sim.run(HOLD + wait);
  if (symptom === "always-on") return sim;
  start.forEach((step, i) => use(sim, step, i < start.length - 1 || symptom !== "no-start", wait));
  if (symptom === "no-stop") stop.forEach((step, i) => use(sim, step, i < stop.length - 1, wait));
  return sim;
}

const shows = (sim: Sim, load: Part, symptom: Symptom) => sim.working.has(load.id) === (symptom === "no-stop" || symptom === "always-on");

/** Everything that could break: each part, and each piece of wire. */
export function faults(circuit: Circuit): Suspect[] {
  const all: Suspect[] = [];
  for (const part of circuit.parts) {
    all.push({ id: part.id, fault: "open", part });
    if (isHand(part.kind) || part.kind.startsWith("contact")) all.push({ id: part.id, fault: "stuck", part });
  }
  for (const { wire } of new Sim(circuit).net.edges) if (wire) all.push({ id: wire.id, fault: "open", wire: wire.id });
  return all;
}

/**
 * Finds one broken part the way a good technician does. It keeps every fault that would look like this,
 * and asks for the one check that rules out the most of them.
 */
export class Finder {
  readonly circuit: Circuit;
  readonly load: Part;
  readonly symptom: Symptom;
  readonly start: Recipe;
  readonly stop: Recipe;
  readonly checks: { check: Check; answer: boolean }[] = [];
  suspects: { suspect: Suspect; sim: Sim }[];
  /** Places that can't be reached on the real machine. */
  readonly skipped = new Set<string>();
  private net = 0;
  private reference: number;
  readonly against: Part | undefined;

  constructor(circuit: Circuit, load: Part, symptom: Symptom) {
    this.circuit = circuit;
    this.load = load;
    this.symptom = symptom;
    this.start = howTo(circuit, load) ?? [];
    this.stop = symptom === "no-stop" ? (howTo(circuit, load, false, this.start) ?? []) : [];
    const supplies = circuit.parts.filter((p) => p.kind === "supply");
    this.against = supplies.find((p) => !p.volts) ?? supplies.at(-1);
    const base = new Sim(circuit);
    this.reference = (this.against && base.net.ends.get(this.against.id)?.[0]) ?? 0;
    this.suspects = faults(circuit)
      .map((suspect) => ({ suspect, sim: play(circuit, suspect, symptom, this.start, this.stop) }))
      .filter(({ suspect, sim }) => {
        if (!shows(sim, load, symptom)) return false;
        // "Stops when I let go" means that it did start.
        return symptom !== "no-hold" || play(circuit, suspect, "no-start", this.start, this.stop).working.has(load.id);
      });
    this.net = base.net.nodes.length;
  }

  /** What someone has to do before measuring, in words. */
  get setup(): string {
    const say = (r: Recipe) => r.map((s) => `${s.part.kind.startsWith("button") ? "press" : "switch"} ${called(s.part)}`).join(", then ");
    if (this.symptom === "always-on") return "Touch nothing, and measure.";
    const first = say(this.start);
    if (this.symptom === "no-hold") return capital(`${first ? `${first}, then let go` : "switch the supply on"}, and measure.`);
    const last = this.symptom === "no-stop" ? this.stop.at(-1) : this.start.at(-1);
    const all = [first, this.symptom === "no-stop" ? say(this.stop) : ""].filter(Boolean).join(", then ");
    if (!all) return "Switch the supply on, and measure.";
    return capital(`${all}${last?.part.kind.startsWith("button") ? ", and keep it pressed while you measure" : ", and measure"}.`);
  }

  truth(check: Check, sim: Sim): boolean {
    return check.kind === "see" ? sim.working.has(check.part.id) : sim.between(check.node, this.reference) >= Math.max(10, check.volts * 0.8);
  }

  /** The check that splits the suspects best, or null when no check can tell them apart. */
  next(): Check | null {
    let best: { check: Check; score: number } | null = null;
    const consider = (check: Check, worth: number) => {
      if (this.skipped.has(this.question(check))) return;
      const yes = this.suspects.filter(({ sim }) => this.truth(check, sim)).length;
      const least = Math.min(yes, this.suspects.length - yes);
      if (least && least * worth > (best?.score ?? 0)) best = { check, score: least * worth };
    };
    // Looking is easier than measuring, so it wins when it is nearly as useful.
    for (const part of this.circuit.parts) if (isLoad(part.kind) && part.id !== this.load.id) consider({ kind: "see", part }, 1.6);
    const seen = new Set<number>();
    for (const part of this.circuit.parts) {
      (this.suspects[0]?.sim.net.ends.get(part.id) ?? []).forEach((node, end) => {
        if (seen.has(node) || node === this.reference || node >= this.net) return;
        seen.add(node);
        // A motor with a dead line still passes some voltage back to it, so the question is always "about 230 V?".
        const volts = Math.max(...this.suspects.map(({ sim }) => sim.between(node, this.reference)));
        consider({ kind: "measure", node, part, end, volts }, 1);
      });
    }
    return (best as { check: Check } | null)?.check ?? null;
  }

  skip(check: Check) {
    this.skipped.add(this.question(check));
  }

  answer(check: Check, yes: boolean) {
    this.checks.push({ check, answer: yes });
    this.suspects = this.suspects.filter(({ sim }) => this.truth(check, sim) === yes);
  }

  /** The check as a question that yes or no answers. */
  question(check: Check): string {
    if (check.kind === "see") return `Is ${called(check.part)} ${check.part.kind === "lamp" || check.part.kind === "load" ? "on" : check.part.kind === "motor" ? "running" : "pulled in"}?`;
    return `Is there about ${Math.round(check.volts)} V between ${placeOf(this.circuit, check.part, check.end)} and ${this.against?.label ?? "neutral"}?`;
  }

  name = (suspect: Suspect) => nameOf(this.circuit, suspect);

  /** What a meter would show on a circuit with this fault. The website uses it for the faults it hides itself. */
  measure(check: Check, fault: Suspect): boolean {
    return this.truth(check, play(this.circuit, fault, this.symptom, this.start, this.stop));
  }
  volts(check: Check, fault: Suspect): number {
    return check.kind === "see" ? 0 : play(this.circuit, fault, this.symptom, this.start, this.stop).between(check.node, this.reference);
  }
}

/** A connection of a part, the way it lies on the drawing: "the top of the fuse F1". */
export function placeOf(circuit: Circuit, part: Part, end: number): string {
  if (part.ends.length === 1) return called(part);
  const twins = circuit.parts.filter((p) => p.label === part.label && p.kind === part.kind && p.name === part.name).sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);
  const which = twins.length > 1 ? ` (${["first", "second", "third", "fourth"][twins.indexOf(part)] ?? `number ${twins.indexOf(part) + 1}`} from the left)` : "";
  if (part.kind === "motor") return `connection ${end + 1} of ${called(part)}`;
  const [a, b] = part.ends as [Point, Point];
  const upright = Math.abs(a[1] - b[1]) >= Math.abs(a[0] - b[0]);
  const [me, other] = end ? [b, a] : [a, b];
  const side = upright ? (me[1] < other[1] ? "top" : "bottom") : me[0] < other[0] ? "left side" : "right side";
  return `the ${side} of ${called(part)}${which}`;
}

/** The parts that a wire leads to, one on each side of a break in it. */
export function sidesOf(circuit: Circuit, wire: string | undefined): (Part | undefined)[] {
  const { edges, ends } = connect(circuit);
  const edge = edges.find((e) => e.wire?.id === wire);
  // Walk along the wires, away from the break, to the nearest part.
  const reach = (from: number | undefined) => {
    const seen = new Set([from]);
    for (const node of seen) {
      const hit = circuit.parts.find((p) => ends.get(p.id)?.includes(node as number));
      if (hit) return hit;
      for (const e of edges) {
        if (!e.wire || e === edge) continue;
        if (e.a === node) seen.add(e.b);
        else if (e.b === node) seen.add(e.a);
      }
    }
    return undefined;
  };
  return [reach(edge?.a), reach(edge?.b)];
}

/** A suspect in words. A wire is named after the parts at its ends. */
export function nameOf(circuit: Circuit, { part, wire, fault }: Suspect): string {
  if (part) return `${called(part)} (${fault === "stuck" ? "stuck closed" : part.kind === "supply" ? "no voltage" : "no connection"})`;
  return `the wire between ${sidesOf(circuit, wire)
    .map((p) => (p ? called(p) : "a loose end"))
    .join(" and ")}`;
}

/** Which symptom a fault gives, or null when nobody would notice it on this load. */
export function symptomOf(circuit: Circuit, load: Part, fault: Suspect): Symptom | null {
  const start = howTo(circuit, load) ?? [];
  const working = (symptom: Symptom, stop: Recipe = []) => play(circuit, fault, symptom, start, stop).working.has(load.id);
  if (start.length && working("always-on")) return "always-on";
  if (!working("no-start")) return "no-start";
  const healthy = play(circuit, null, "no-hold", start, []);
  if (healthy.working.has(load.id) && !working("no-hold")) return "no-hold";
  const stop = howTo(circuit, load, false, start);
  return stop?.length && working("no-stop", stop) ? "no-stop" : null;
}
