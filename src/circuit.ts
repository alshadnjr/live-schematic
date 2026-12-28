/** A drawing as data: what is on it, where it is, and which wires join it. All places are pixels on the picture. */
export type Point = [x: number, y: number];
export type Box = [x: number, y: number, width: number, height: number];

export const KINDS = {
  supply: { name: "Supply", ends: 1 },
  "button-no": { name: "Push button, normally open", ends: 2 },
  "button-nc": { name: "Push button, normally closed", ends: 2 },
  "switch-no": { name: "Switch, normally open", ends: 2 },
  "switch-nc": { name: "Switch, normally closed", ends: 2 },
  "contact-no": { name: "Relay contact, normally open", ends: 2 },
  "contact-nc": { name: "Relay contact, normally closed", ends: 2 },
  fuse: { name: "Fuse", ends: 2 },
  link: { name: "Always lets power through", ends: 2 },
  coil: { name: "Relay or contactor coil", ends: 2 },
  timer: { name: "Timer coil, on-delay", ends: 2 },
  lamp: { name: "Lamp", ends: 2 },
  load: { name: "Other load", ends: 2 },
  motor: { name: "Motor, three-phase", ends: 3 },
} as const;
export type Kind = keyof typeof KINDS;

export type Part = {
  id: string;
  kind: Kind;
  /** What the drawing prints next to it. Parts with the same label are one device: a coil K1 moves every contact K1. */
  label: string;
  /** What a person calls it: "Start button". */
  name: string;
  box: Box;
  /** Where wires meet it. */
  ends: Point[];
  /** Supply: its voltage. Coil, lamp or load: the voltage it is made for. */
  volts?: number;
  /** Supply only, in degrees. Three-phase supplies are 0, -120 and -240. */
  phase?: number;
  /** Timer only. */
  seconds?: number;
};
export type Wire = { id: string; path: Point[] };
export type Circuit = { name: string; width: number; height: number; parts: Part[]; wires: Wire[] };

export const isLoad = (kind: Kind) => kind === "coil" || kind === "timer" || kind === "lamp" || kind === "load" || kind === "motor";
/** Things a person can press or flip. */
export const isHand = (kind: Kind) => kind.startsWith("button") || kind.startsWith("switch");
/** Closed when nobody touches it and nothing is switched on. */
export const restsClosed = (kind: Kind) => kind.endsWith("-nc") || kind === "fuse" || kind === "link";

/** One piece of wire or one part, between two nodes. A node is every place that is joined by touching. */
export type Edge = { a: number; b: number; wire?: { id: string; path: Point[] }; part?: Part };
export type Net = { nodes: Point[]; edges: Edge[]; ends: Map<string, number[]> };

const TOUCH = 5;
const near = (a: Point, b: Point) => Math.abs(a[0] - b[0]) <= TOUCH && Math.abs(a[1] - b[1]) <= TOUCH;

/** How far point p is from the line a-b, and how far along that line. */
export function along(p: Point, a: Point, b: Point): { gap: number; at: number } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const at = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return { gap: Math.hypot(p[0] - a[0] - at * dx, p[1] - a[1] - at * dy), at };
}

/** Joins what touches. A wire that ends in the middle of another one makes a junction. Two wires that only cross do not. */
export function connect(circuit: Circuit): Net {
  const nodes: Point[] = [];
  const node = (p: Point) => {
    const found = nodes.findIndex((n) => near(n, p));
    return found >= 0 ? found : nodes.push(p) - 1;
  };
  const ends = new Map(circuit.parts.map((part) => [part.id, part.ends.map(node)]));
  for (const { path } of circuit.wires) for (const p of [path[0], path.at(-1)]) if (p) node(p);

  const edges: Edge[] = [];
  for (const { id, path } of circuit.wires) {
    let piece: Point[] = path.slice(0, 1);
    let from = node(path[0] as Point);
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1] as Point, path[i] as Point];
      const cuts = nodes
        .map((n, index) => ({ index, n, ...along(n, a, b) }))
        .filter((c) => c.gap <= TOUCH && c.index !== from)
        .sort((x, y) => x.at - y.at);
      for (const cut of cuts) {
        if (cut.index === from) continue;
        edges.push({ a: from, b: cut.index, wire: { id: `${id}.${edges.length}`, path: [...piece, cut.n] } });
        piece = [cut.n];
        from = cut.index;
      }
      piece.push(b);
    }
  }
  for (const part of circuit.parts) {
    if (part.kind === "supply" || part.kind === "motor") continue;
    const [a, b] = ends.get(part.id) as [number, number];
    edges.push({ a, b, part });
  }
  return { nodes, edges, ends };
}

const text = (value: unknown, most: number) => typeof value === "string" && value.trim().length > 0 && value.length <= most;
const number = (value: unknown, low: number, high: number): value is number => typeof value === "number" && value >= low && value <= high;
const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && p.every((v) => number(v, -50, 20000));

/** Everything wrong with a file, in words. An empty list means it is safe to use. */
export function mistakes(input: unknown): string[] {
  const list: string[] = [];
  const c = input as Partial<Circuit> | null;
  if (typeof c !== "object" || c === null || !Array.isArray(c.parts) || !Array.isArray(c.wires)) return ["This is not a Live Schematic file. It needs a list of parts and a list of wires."];
  if (!text(c.name, 80)) list.push("name must be a text of at most 80 characters.");
  if (!number(c.width, 50, 20000) || !number(c.height, 50, 20000)) list.push("width and height must be the size of the picture, in pixels.");
  if (c.parts.length > 300 || c.wires.length > 3000) return [...list, "At most 300 parts and 3000 wires."];
  const seen = new Set<string>();
  c.parts.forEach((part: Partial<Part>, i) => {
    const where = `Part ${i + 1}${typeof part?.label === "string" ? ` (${part.label.slice(0, 20)})` : ""}`;
    if (!part || !text(part.id, 40)) return list.push(`${where}: id is missing.`);
    if (seen.has(part.id as string)) list.push(`${where}: the id "${part.id}" is used twice.`);
    seen.add(part.id as string);
    if (!part.kind || !Object.hasOwn(KINDS, part.kind)) return list.push(`${where}: kind must be one of ${Object.keys(KINDS).join(", ")}.`);
    if (!text(part.label, 20)) list.push(`${where}: label must be a text of at most 20 characters.`);
    if (!text(part.name, 60)) list.push(`${where}: name must be a text of at most 60 characters.`);
    if (!Array.isArray(part.box) || part.box.length !== 4 || !part.box.every((v) => number(v, -50, 20000))) list.push(`${where}: box must be [x, y, width, height].`);
    const ends = KINDS[part.kind].ends;
    if (!Array.isArray(part.ends) || part.ends.length !== ends || !part.ends.every(isPoint)) list.push(`${where}: ends must be ${ends} ${ends > 1 ? "places" : "place"}, each [x, y].`);
    if (part.volts !== undefined && !number(part.volts, 0, 1000)) list.push(`${where}: volts must be from 0 to 1000.`);
    if (part.kind === "supply" && part.volts === undefined) list.push(`${where}: a supply needs volts. Neutral and 0 V have 0.`);
    if (part.phase !== undefined && !number(part.phase, -360, 360)) list.push(`${where}: phase must be from -360 to 360.`);
    if (part.seconds !== undefined && !number(part.seconds, 0, 3600)) list.push(`${where}: seconds must be from 0 to 3600.`);
    return 0;
  });
  c.wires.forEach((wire: Partial<Wire>, i) => {
    if (!wire || !text(wire.id, 40) || !Array.isArray(wire.path) || wire.path.length < 2 || wire.path.length > 500 || !wire.path.every(isPoint))
      list.push(`Wire ${i + 1}: needs an id and a path of at least two places.`);
  });
  return list;
}

export type Doubt = { text: string; part?: string };

/** The file is fine, but the reading may not be. A person should look at these before trusting the simulation. */
export function doubts(circuit: Circuit): Doubt[] {
  const net = connect(circuit);
  const list: Doubt[] = [];
  for (const part of circuit.parts) {
    const loose = (net.ends.get(part.id) ?? []).filter((n) => !net.edges.some((e) => e.wire && (e.a === n || e.b === n)) && ![...net.ends].some(([id, ends]) => id !== part.id && ends.includes(n)));
    if (loose.length) list.push({ part: part.id, text: `${part.label} has ${loose.length === part.ends.length ? "no wires" : "an end with no wire"}.` });
    if (part.kind.startsWith("contact") && !circuit.parts.some((p) => p.label === part.label && (p.kind === "coil" || p.kind === "timer")))
      list.push({ part: part.id, text: `${part.label} is a relay contact, but no coil has that label.` });
  }
  if (new Set(circuit.parts.filter((p) => p.kind === "supply").map((p) => `${p.volts} ${p.phase ?? 0}`)).size < 2)
    list.push({ text: "Current needs two different supplies, for example 230 V and neutral." });
  return list;
}
