import { type Circuit, connect, isLoad, type Net, type Part, restsClosed } from "./circuit.ts";

/** One simulated step. A relay needs a step to move after its coil gets power, like a real one. */
export const STEP = 0.05;

export type Fault = "open" | "stuck";
type Complex = [re: number, im: number];
export type Trouble = { kind: "short" | "chatter"; label: string };

const WIRE = 1000; // siemens. Almost perfect, so the voltage drop is too small to see.
const CLOSED = 200;
const LEAK = 1e-9; // keeps parts that touch nothing from having no answer
const LOAD: Partial<Record<Part["kind"], number>> = { coil: 1 / 800, timer: 1 / 800, lamp: 1 / 800, load: 1 / 100, motor: 1 / 40 };
const BLOWS = 100; // ampere
const radians = (degrees: number) => (degrees * Math.PI) / 180;
export const size = ([re, im]: Complex) => Math.hypot(re, im);
const minus = (a: Complex, b: Complex): Complex => [a[0] - b[0], a[1] - b[1]];

export class Sim {
  readonly circuit: Circuit;
  readonly net: Net;
  /** Labels of buttons being pressed and switches that were flipped. */
  readonly held = new Set<string>();
  /** Part id or wire id, and what is wrong with it. */
  readonly faults = new Map<string, Fault>();
  /** Labels of coils that have pulled in. */
  readonly on = new Set<string>();
  readonly blown = new Set<string>();
  private since = new Map<string, number>();
  private moves: number[] = [];
  time = 0;
  private began = new Map<string, number>();
  trouble: Trouble | null = null;
  volts: Complex[] = [];
  /** Current through every edge of the net, from a to b. */
  amps: Complex[] = [];
  /** 1 when power moves from a to b, -1 when it moves back, 0 when there is none. */
  flow: number[] = [];
  /** Ids of loads that are working. */
  working = new Set<string>();
  /** Motors turn 1 forwards, -1 backwards. */
  turning = new Map<string, number>();

  constructor(circuit: Circuit) {
    this.circuit = circuit;
    this.net = connect(circuit);
    this.solve();
  }

  /** Where the contact should be, going only by what a person can see: hands, and relays that pulled in. */
  expected(part: Part): boolean {
    const moved = part.kind.startsWith("contact") ? this.on.has(part.label) : this.held.has(part.label);
    return restsClosed(part.kind) !== moved;
  }
  /** Where it really is, faults included. */
  closed(part: Part): boolean {
    const fault = this.faults.get(part.id);
    if (fault || this.blown.has(part.id)) return fault === "stuck";
    return this.expected(part);
  }

  /** Runs the circuit for some seconds. */
  press(label: string) {
    this.held.add(label);
    this.began.set(label, this.time);
    this.solve();
  }
  /** On a busy computer no step may have run since the press. A relay still gets its time to pull in. */
  release(label: string) {
    this.run((this.began.get(label) ?? this.time) + 0.15 - this.time);
    this.held.delete(label);
    this.solve();
  }

  run(seconds: number) {
    for (let i = Math.round(seconds / STEP); i > 0; i--) this.step();
  }

  /** Returns true when something changed. */
  step(): boolean {
    this.time += STEP;
    let changed = false;
    for (const part of this.circuit.parts) {
      if (part.kind !== "coil" && part.kind !== "timer") continue;
      const live = this.working.has(part.id);
      if (!live) this.since.delete(part.id);
      else if (!this.since.has(part.id)) this.since.set(part.id, this.time);
      const pulled = live && this.time - (this.since.get(part.id) as number) >= (part.kind === "timer" ? (part.seconds ?? 3) : 0) - 1e-9;
      if (pulled === this.on.has(part.label)) continue;
      if (pulled) this.on.add(part.label);
      else this.on.delete(part.label);
      changed = true;
      // A relay that switches itself off again and again buzzes. Real ones burn out that way.
      this.moves = [...this.moves.filter((t) => t > this.time - 1), this.time];
      if (this.moves.length > 12) this.trouble = { kind: "chatter", label: part.label };
    }
    if (changed) this.solve();
    return changed;
  }

  /** Seconds a timer has been counting, or null when it is not. */
  counting(part: Part): number | null {
    const since = this.since.get(part.id);
    return part.kind === "timer" && since !== undefined && !this.on.has(part.label) ? this.time - since : null;
  }

  reset() {
    this.held.clear();
    this.on.clear();
    this.blown.clear();
    this.since.clear();
    this.moves = [];
    this.trouble = null;
    this.solve();
  }

  copy(): Sim {
    const twin = new Sim(this.circuit);
    for (const key of ["held", "on", "blown"] as const) for (const v of this[key]) twin[key].add(v);
    for (const [k, v] of this.faults) twin.faults.set(k, v);
    twin.since = new Map(this.since);
    twin.time = this.time;
    twin.solve();
    return twin;
  }

  between(a: number, b: number): number {
    return size(minus(this.volts[a] ?? [0, 0], this.volts[b] ?? [0, 0]));
  }

  /** Works out every voltage and current. Call it after changing `held` or `faults`. */
  solve() {
    this.balance();
    // A short circuit blows its fuse, and then everything has to be worked out again.
    const blew = this.net.edges.filter((e, i) => e.part?.kind === "fuse" && size(this.amps[i] as Complex) > BLOWS);
    if (blew.length) {
      for (const e of blew) this.blown.add((e.part as Part).id);
      this.trouble = { kind: "short", label: blew[0]?.part?.label ?? "" };
      this.balance();
    } else if (this.amps.some((a) => size(a) > BLOWS)) this.trouble = { kind: "short", label: "" };
    else if (this.trouble?.kind === "short" && !this.blown.size) this.trouble = null;
  }

  private balance() {
    const { nodes, edges, ends } = this.net;
    // A motor has a hidden point in its middle, where its three windings meet.
    const motors = this.circuit.parts.filter((p) => p.kind === "motor");
    const count = nodes.length + motors.length;
    const rows = Array.from({ length: count }, (_, i) => {
      const row = new Float64Array(count + 2);
      row[i] = LEAK;
      return row;
    });
    const join = (a: number, b: number, g: number) => {
      if (a === b || !g) return;
      const [ra, rb] = [rows[a] as Float64Array, rows[b] as Float64Array];
      ra[a] = (ra[a] as number) + g;
      rb[b] = (rb[b] as number) + g;
      ra[b] = (ra[b] as number) - g;
      rb[a] = (rb[a] as number) - g;
    };
    const eases = edges.map((e) => (e.wire ? (this.faults.has(e.wire.id) ? 0 : WIRE) : this.ease(e.part as Part)));
    edges.forEach((e, i) => join(e.a, e.b, eases[i] as number));
    motors.forEach((m, i) => {
      if (this.faults.get(m.id) !== "open") for (const n of ends.get(m.id) as number[]) join(n, nodes.length + i, LOAD.motor as number);
    });
    for (const part of this.circuit.parts) {
      if (part.kind !== "supply" || this.faults.has(part.id)) continue;
      const n = (ends.get(part.id) as number[])[0] as number;
      const row = rows[n] as Float64Array;
      // A supply is a very strong push towards its own voltage.
      const push = 1e5;
      row[n] = (row[n] as number) + push;
      row[count] = (row[count] as number) + push * (part.volts ?? 0) * Math.cos(radians(part.phase ?? 0));
      row[count + 1] = (row[count + 1] as number) + push * (part.volts ?? 0) * Math.sin(radians(part.phase ?? 0));
    }
    this.volts = eliminate(rows);
    this.amps = edges.map((e, i) => {
      const [re, im] = minus(this.volts[e.a] as Complex, this.volts[e.b] as Complex);
      return [re * (eases[i] as number), im * (eases[i] as number)];
    });
    this.flow = this.amps.map((amps, i) => this.direction(amps, edges[i]?.a as number));

    this.working.clear();
    this.turning.clear();
    for (const part of this.circuit.parts) {
      if (!isLoad(part.kind) || this.faults.has(part.id)) continue;
      const at = ends.get(part.id) as number[];
      if (part.kind === "motor") {
        const turn = this.turn(at, nodes.length + motors.indexOf(part));
        if (turn) {
          this.working.add(part.id);
          this.turning.set(part.id, turn);
        }
      } else if (this.between(at[0] as number, at[1] as number) >= this.needs(part)) this.working.add(part.id);
    }
  }

  /** A coil pulls in at about 70 % of its voltage. */
  needs(part: Part): number {
    const supplies = this.circuit.parts.filter((p) => p.kind === "supply" && p.volts).map((p) => p.volts as number);
    return 0.7 * (part.volts || Math.min(...supplies, 1000));
  }

  private ease(part: Part): number {
    if (isLoad(part.kind)) return this.faults.has(part.id) ? 0 : (LOAD[part.kind] as number);
    return this.closed(part) ? CLOSED : 0;
  }

  /** A three-phase motor needs all three. Their order decides which way it turns. */
  private turn(at: number[], middle: number): number {
    const star = this.volts[middle] as Complex;
    const [a, b, c] = at.map((n) => minus(this.volts[n] as Complex, star)) as [Complex, Complex, Complex];
    const least = Math.min(size(a), size(b), size(c));
    if (least < 20) return 0;
    const cross = (p: Complex, q: Complex) => (p[0] * q[1] - p[1] * q[0]) / (size(p) * size(q));
    const turn = cross(a, b) + cross(b, c) + cross(c, a);
    return Math.abs(turn) < 2 ? 0 : turn < 0 ? 1 : -1;
  }

  /** Power goes from the supply to the load on a live wire. On the way back, at 0 V, we follow the current itself. */
  private direction(amps: Complex, a: number): number {
    if (size(amps) < 1e-3) return 0;
    const v = this.volts[a] as Complex;
    const power = v[0] * amps[0] + v[1] * amps[1];
    return Math.sign(size(v) > 2 ? power : amps[0] || amps[1]);
  }
}

/** Solves the two halves of the voltages at once, by elimination. The rows are changed. */
function eliminate(rows: Float64Array[]): Complex[] {
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    const row = rows[i] as Float64Array;
    for (let j = i + 1; j < n; j++) {
      const other = rows[j] as Float64Array;
      const share = (other[i] as number) / (row[i] as number);
      if (!share) continue;
      for (let k = i; k < n + 2; k++) other[k] = (other[k] as number) - share * (row[k] as number);
    }
  }
  const out: Complex[] = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const row = rows[i] as Float64Array;
    let [re, im] = [row[n] as number, row[n + 1] as number];
    for (let k = i + 1; k < n; k++) {
      re -= (row[k] as number) * (out[k] as Complex)[0];
      im -= (row[k] as number) * (out[k] as Complex)[1];
    }
    out[i] = [re / (row[i] as number), im / (row[i] as number)];
  }
  return out;
}
