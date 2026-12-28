import { along, type Circuit, KINDS, type Part, type Point, type Wire } from "./circuit.ts";
import type { Gray } from "./sheet.ts";

/**
 * Follows the wires in a picture. No AI: it looks at the ink between the parts.
 *
 * 1. Dark pixels become ink, compared with the paper around them.
 * 2. The parts are erased, so only wires, letters and dirt are left.
 * 3. Every line is thinned to one pixel and followed from end to end.
 * 4. Where four lines meet, a dot means "joined". Without a dot, they only cross.
 * 5. Lines that reach fewer than two parts are letters or dirt, and are dropped.
 */

/** True where there is ink. */
export function ink({ width, height, data }: Gray): Uint8Array {
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[y * width + x] as number;
      sums[(y + 1) * (width + 1) + x + 1] = (sums[y * (width + 1) + x + 1] as number) + row;
    }
  }
  const at = (x: number, y: number) => sums[y * (width + 1) + x] as number;
  const out = new Uint8Array(width * height);
  const r = Math.max(12, Math.round(width / 60));
  for (let y = 0; y < height; y++) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(height, y + r + 1)];
    for (let x = 0; x < width; x++) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(width, x + r + 1)];
      const mean = (at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0)) / ((x1 - x0) * (y1 - y0));
      if ((data[y * width + x] as number) < mean * 0.8 - 6) out[y * width + x] = 1;
    }
  }
  return out;
}

/** Thins ink to lines of one pixel (Zhang and Suen, 1984). */
export function thin(mask: Uint8Array, width: number): Uint8Array {
  const m = mask.slice();
  const ring = [-width, -width + 1, 1, width + 1, width, width - 1, -1, -width - 1];
  let live: number[] = [];
  m.forEach((v, i) => v && live.push(i));
  for (let changed = true; changed; ) {
    changed = false;
    for (const pass of [0, 1]) {
      const gone: number[] = [];
      for (const i of live) {
        let count = 0;
        let turns = 0;
        for (let k = 0; k < 8; k++) {
          const here = m[i + (ring[k] as number)] as number;
          count += here;
          if (!here && m[i + (ring[(k + 1) % 8] as number)]) turns++;
        }
        if (count < 2 || count > 6 || turns !== 1) continue;
        const [n, e, s, w] = [m[i - width], m[i + 1], m[i + width], m[i - 1]];
        if (pass === 0 ? (n && e && s) || (e && s && w) : (n && e && w) || (n && s && w)) continue;
        gone.push(i);
      }
      for (const i of gone) m[i] = 0;
      if (gone.length) {
        changed = true;
        live = live.filter((i) => m[i]);
      }
    }
  }
  return m;
}

/** Drops places that a straight line passes anyway. */
export function simplify(path: Point[], slack: number): Point[] {
  if (path.length < 3) return path;
  const [first, last] = [path[0] as Point, path.at(-1) as Point];
  let worst = 0;
  let at = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const { gap } = along(path[i] as Point, first, last);
    if (gap > worst) [worst, at] = [gap, i];
  }
  return worst <= slack ? [first, last] : [...simplify(path.slice(0, at + 1), slack).slice(0, -1), ...simplify(path.slice(at), slack)];
}

type Line = { a: number; b: number; path: Point[] };
type Spot = { at: Point; dot: boolean; end?: string; part?: string };

export type Traced = { wires: Wire[]; parts: Part[] };

/** The parts need a box and a kind. Where the wires meet them is found here, unless `keep` is set. */
export function trace(gray: Gray, parts: Part[], keep = false): Traced {
  const { width, height } = gray;
  const mask = ink(gray);
  const clear = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 0;
  };
  for (let x = 0; x < width; x++) for (const y of [0, height - 1]) clear(x, y);
  for (let y = 0; y < height; y++) for (const x of [0, width - 1]) clear(x, y);

  for (const { box } of parts) {
    const [x0, y0, w, h] = box.map(Math.round) as [number, number, number, number];
    for (let y = y0; y <= y0 + h; y++) for (let x = x0; x <= x0 + w; x++) clear(x, y);
  }
  const pen = penWidth(mask, width);
  const bones = thin(mask, width);
  // A dot fills the four corners between two lines that cross. Without one they are paper.
  const dotted = (p: Point, [dx, dy]: Point) => {
    const r = pen * 1.15 + 0.5;
    const turn = Math.atan2(dy, dx) + Math.PI / 4;
    let full = 0;
    for (let k = 0; k < 4; k++) full += mask[Math.round(p[1] + r * Math.sin(turn + (k * Math.PI) / 2)) * width + Math.round(p[0] + r * Math.cos(turn + (k * Math.PI) / 2))] ?? 0;
    return full >= 3;
  };

  const { spots, lines } = follow(bones, width, pen);
  spots.forEach((spot, i) => {
    const line = lines.filter((l) => l.a === i || l.b === i).reduce<Line | null>((a, b) => (a && a.path.length >= b.path.length ? a : b), null);
    spot.dot = !!line && dotted(spot.at, heading(line, i));
  });
  bridge(spots, lines, pen);
  cross(spots, lines);

  // Loose ends next to a part belong to it.
  const count = (n: number) => lines.reduce((sum, l) => sum + Number(l.a === n) + Number(l.b === n), 0);
  const reach = pen * 3 + 3;
  spots.forEach((spot, i) => {
    if (count(i) !== 1) return;
    let best = reach;
    for (const { id, box } of parts) {
      const [x, y, w, h] = box;
      const gap = Math.hypot(Math.max(x - spot.at[0], 0, spot.at[0] - x - w), Math.max(y - spot.at[1], 0, spot.at[1] - y - h));
      if (gap < best) [best, spot.part] = [gap, id];
    }
  });
  // The pen can also skip where a wire leaves another one. Such an end points straight at a wire close by.
  spots.slice().forEach((spot, i) => {
    const own = lines.find((l) => l.a === i || l.b === i) as Line;
    if (count(i) !== 1 || spot.part || own.path.length < pen * 4) return;
    const back = heading(own, i);
    let best: { line: Line; at: number; gap: number } | null = null;
    for (const line of lines)
      if (line !== own)
        line.path.forEach((p, at) => {
          const gap = Math.hypot(p[0] - spot.at[0], p[1] - spot.at[1]);
          if (gap <= pen * 3 + 4 && gap < (best?.gap ?? 99) && dot(back, [(p[0] - spot.at[0]) / gap, (p[1] - spot.at[1]) / gap]) < -0.85) best = { line, at, gap };
        });
    if (best) own[own.a === i ? "a" : "b"] = split(spots, lines, (best as { line: Line }).line, (best as { at: number }).at, pen);
  });
  // A junction right beside a part leaves too little wire to see after thinning. The ink still shows it.
  const inked = (p: Point, q: Point) => {
    const steps = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])) - 1;
    let dark = 0;
    for (let k = 0; k < steps; k++) dark += mask[Math.round(p[1] + ((q[1] - p[1]) * k) / steps) * width + Math.round(p[0] + ((q[0] - p[0]) * k) / steps)] ?? 0;
    return dark >= steps * 0.9;
  };
  for (const { id, kind, box } of parts) {
    const [x, y, w, h] = box;
    for (let more: number = KINDS[kind].ends; more > 0; more--) {
      let best: { line: Line; at: number; to: Point; gap: number } | null = null;
      for (const line of lines)
        line.path.forEach((p, at) => {
          const to: Point = [Math.max(x, Math.min(x + w, p[0])), Math.max(y, Math.min(y + h, p[1]))];
          const gap = Math.hypot(to[0] - p[0], to[1] - p[1]);
          if (gap > pen * 5 || gap >= (best?.gap ?? 99) || spots.some((s) => s.part === id && Math.hypot(s.at[0] - to[0], s.at[1] - to[1]) < 16) || !inked(p, to)) return;
          best = { line, at, to, gap };
        });
      if (!best) break;
      const { line, at, to } = best as { line: Line; at: number; to: Point };
      const joint = split(spots, lines, line, at, pen);
      const from = (spots[joint] as Spot).at;
      lines.push({ a: joint, b: spots.push({ at: to, dot: false, part: id }) - 1, path: [from, to] });
    }
  }
  prune(spots, lines);

  const placed = parts.map((part) => (keep ? part : { ...part, ends: ends(part, spots, lines) }));
  for (const part of placed) {
    const mine = spots.map((s, i) => ({ s, i })).filter(({ s }) => s.part === part.id);
    for (const { s } of mine) {
      const end = part.ends.reduce((a, b) => (Math.hypot(b[0] - s.at[0], b[1] - s.at[1]) < Math.hypot(a[0] - s.at[0], a[1] - s.at[1]) ? b : a));
      // A line that touches the part somewhere else is a letter, or the dashed line between a button and its other contacts.
      if (Math.hypot(end[0] - s.at[0], end[1] - s.at[1]) <= Math.max(reach * 1.6, 14)) s.at = end;
      else delete s.part;
    }
  }
  prune(spots, lines);
  // A sliver of the symbol itself, left along the side of a box that is a little too small.
  for (const l of [...lines]) {
    const [a, b] = [spots[l.a] as Spot, spots[l.b] as Spot];
    const box = a.part !== undefined && a.part === b.part && parts.find((p) => p.id === a.part)?.box;
    if (box && l.path.every(([x, y]) => x > box[0] - reach && y > box[1] - reach && x < box[0] + box[2] + reach && y < box[1] + box[3] + reach)) lines.splice(lines.indexOf(l), 1);
  }
  prune(spots, lines);
  const slack = pen * 0.7;
  return {
    parts: placed,
    wires: lines.map((l, i) => {
      const path = simplify(l.path, slack).map((p) => [Math.round(p[0]), Math.round(p[1])] as Point);
      path[0] = (spots[l.a] as Spot).at.map(Math.round) as Point;
      path[path.length - 1] = (spots[l.b] as Spot).at.map(Math.round) as Point;
      return { id: `w${i + 1}`, path: square(path) };
    }),
  };
}

/** How wide most lines are. */
function penWidth(mask: Uint8Array, width: number): number {
  const runs = new Map<number, number>();
  let run = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && (i + 1) % width) run++;
    else {
      if (run > 1 && run < 16) runs.set(run, (runs.get(run) ?? 0) + 1);
      run = 0;
    }
  }
  return [...runs].reduce((a, b) => (b[1] > a[1] ? b : a), [3, 0])[0];
}

/** Turns thinned pixels into places and the lines between them. */
function follow(bones: Uint8Array, width: number, pen: number): { spots: Spot[]; lines: Line[] } {
  const ring = [-width, 1, width, -1, -width + 1, width + 1, width - 1, -width - 1];
  const next = (i: number) => ring.map((d) => i + d).filter((j) => bones[j]);
  const place = (i: number): Point => [i % width, Math.floor(i / width)];
  const pixels: number[] = [];
  bones.forEach((v, i) => v && pixels.push(i));
  const joints = new Map<number, number>();
  const spots: Spot[] = [];
  // Lines meet where a walk around the pixel finds three or more of them.
  const round = [-width, -width + 1, 1, width + 1, width, width - 1, -1, -width - 1];
  const turns = (i: number) => round.reduce((n, d, k) => n + Number(!bones[i + d] && !!bones[i + (round[(k + 1) % 8] as number)]), 0);
  const joint = pixels.filter((i) => turns(i) >= 3 || next(i).length >= 4);
  for (const i of joint) {
    const p = place(i);
    const merge = spots.findIndex((s) => Math.hypot(s.at[0] - p[0], s.at[1] - p[1]) <= pen * 1.5 + 1);
    joints.set(i, merge >= 0 ? merge : spots.push({ at: p, dot: false }) - 1);
  }
  // Put each meeting place in the middle of its pixels.
  spots.forEach((s, n) => {
    const mine = joint.filter((i) => joints.get(i) === n).map(place);
    s.at = [mine.reduce((a, p) => a + p[0], 0) / mine.length, mine.reduce((a, p) => a + p[1], 0) / mine.length];
  });
  for (const i of pixels) if (!joints.has(i) && next(i).length === 1) joints.set(i, spots.push({ at: place(i), dot: false }) - 1);

  const lines: Line[] = [];
  const used = new Set<number>();
  for (const [start, a] of joints)
    for (const first of next(start)) {
      if (joints.has(first)) {
        const b = joints.get(first) as number;
        if (a < b && !lines.some((l) => l.a === a && l.b === b && l.path.length === 2)) lines.push({ a, b, path: [place(start), place(first)] });
        continue;
      }
      if (used.has(first)) continue;
      const path = [start, first];
      used.add(first);
      for (let at = first; ; ) {
        const options = next(at).filter((j) => j !== path.at(-2) && !used.has(j));
        const end = options.find((j) => joints.has(j) && (path.length > pen * 6 || joints.get(j) !== a));
        const go = end ?? options.find((j) => !joints.has(j));
        if (go === undefined) break;
        path.push(go);
        if (end !== undefined) break;
        used.add(go);
        at = go;
      }
      // A line can stop at a pixel that doesn't look like an end, for example beside a part that was erased.
      const b = joints.get(path.at(-1) as number) ?? spots.push({ at: place(path.at(-1) as number), dot: false }) - 1;
      if (a === b && path.length < pen * 6) continue;
      lines.push({ a, b, path: path.map(place) });
    }
  return { spots, lines };
}

/** The way a line leaves a place, measured a few pixels on. */
function heading(line: Line, from: number, far = 14): Point {
  const path = line.a === from ? line.path : [...line.path].reverse();
  const p = path[0] as Point;
  const q = path[Math.min(far, path.length - 1)] as Point;
  const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  return [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
}
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];

/** Joins two lines into one at a place. */
function splice(lines: Line[], one: Line, two: Line, at: number) {
  const start = one.b === at ? one.path : [...one.path].reverse();
  const end = two.a === at ? two.path : [...two.path].reverse();
  const joined = { a: one.b === at ? one.a : one.b, b: two.a === at ? two.b : two.a, path: [...start, ...end] };
  lines.splice(lines.indexOf(one), 1);
  lines.splice(lines.indexOf(two), 1, joined);
}

/** Makes a meeting place on a line, or takes the one it already has there. */
function split(spots: Spot[], lines: Line[], line: Line, at: number, pen: number): number {
  if (at < pen * 2) return line.a;
  if (at > line.path.length - pen * 2) return line.b;
  const joint = spots.push({ at: line.path[at] as Point, dot: true }) - 1;
  lines.splice(lines.indexOf(line), 1, { a: line.a, b: joint, path: line.path.slice(0, at + 1) }, { a: joint, b: line.b, path: line.path.slice(at) });
  return joint;
}

/** Closes small gaps where the pen skipped: two ends that point at each other. */
function bridge(spots: Spot[], lines: Line[], pen: number) {
  const reach = pen * 3 + 4;
  const loose = () => spots.map((_, i) => ({ i, on: lines.filter((l) => l.a === i || l.b === i) })).filter(({ on }) => on.length === 1 && (on[0] as Line).path.length > pen);
  const ends = loose();
  const done = new Set<number>();
  for (const one of ends)
    for (const two of ends) {
      if (one.i >= two.i || done.has(one.i) || done.has(two.i)) continue;
      const [p, q] = [(spots[one.i] as Spot).at, (spots[two.i] as Spot).at];
      const gap = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (gap > reach) continue;
      const [l1, l2] = [lines.find((l) => l.a === one.i || l.b === one.i) as Line, lines.find((l) => l.a === two.i || l.b === two.i) as Line];
      if (l1 === l2 || dot(heading(l1, one.i), heading(l2, two.i)) > -0.95) continue;
      const across: Point = [(q[0] - p[0]) / (gap || 1), (q[1] - p[1]) / (gap || 1)];
      if (gap > pen && dot(heading(l1, one.i), across) > -0.8) continue;
      done.add(one.i).add(two.i);
      if (l2.a === two.i) l2.a = one.i;
      else l2.b = one.i;
      splice(lines, l1, l2, one.i);
    }
}

/** Four lines and no dot: two wires that cross. Pairs the lines that go straight on. */
function cross(spots: Spot[], lines: Line[]) {
  // Thinning can split one crossing into two places close together.
  for (const l of [...lines]) {
    const [a, b] = [spots[l.a] as Spot, spots[l.b] as Spot];
    if (l.a === l.b || l.path.length > 9) continue;
    const on = (n: number) => lines.filter((x) => x.a === n || x.b === n).length;
    if (on(l.a) < 3 || on(l.b) < 3) continue;
    lines.splice(lines.indexOf(l), 1);
    a.at = [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2];
    a.dot ||= b.dot;
    const [keep, drop] = [l.a, l.b];
    for (const x of lines) {
      if (x.a === drop) x.a = keep;
      if (x.b === drop) x.b = keep;
    }
  }
  spots.forEach((spot, i) => {
    const on = lines.filter((l) => l.a === i || l.b === i);
    if (on.length !== 4 || spot.dot || on.some((l) => l.a === l.b)) return;
    const [first, ...rest] = on as [Line, Line, Line, Line];
    const straight = rest.reduce((a, b) => (dot(heading(first, i), heading(b, i)) < dot(heading(first, i), heading(a, i)) ? b : a));
    const others = rest.filter((l) => l !== straight) as [Line, Line];
    if (dot(heading(first, i), heading(straight, i)) > -0.8 || dot(heading(others[0], i), heading(others[1], i)) > -0.8) return;
    splice(lines, first, straight, i);
    splice(lines, others[0], others[1], i);
  });
}

/** Cuts lines that end nowhere, again and again, and joins what is left in one piece. */
function prune(spots: Spot[], lines: Line[]) {
  for (let again = true; again; ) {
    again = false;
    const on = spots.map(() => 0);
    for (const l of lines) for (const n of [l.a, l.b]) on[n] = (on[n] as number) + 1;
    for (const l of [...lines])
      if ((on[l.a] === 1 && !(spots[l.a] as Spot).part) || (on[l.b] === 1 && !(spots[l.b] as Spot).part) || l.a === l.b) {
        lines.splice(lines.indexOf(l), 1);
        again = true;
      }
  }
  // A drawing's frame is a closed loop, so it has no loose ends. It touches no part either.
  const group = spots.map((_, i) => i);
  const top = (i: number): number => (group[i] === i ? i : top(group[i] as number));
  for (const l of lines) group[top(l.a)] = top(l.b);
  const reached = new Map<number, number>();
  spots.forEach((s, i) => s.part && reached.set(top(i), (reached.get(top(i)) ?? 0) + 1));
  for (const l of [...lines]) if ((reached.get(top(l.a)) ?? 0) < 1) lines.splice(lines.indexOf(l), 1);
  spots.forEach((spot, i) => {
    const on = lines.filter((l) => l.a === i || l.b === i);
    if (on.length === 2 && !spot.part && on[0] !== on[1]) splice(lines, on[0] as Line, on[1] as Line, i);
  });
}

/** Where wires meet a part. With too many places to choose from, the two that face each other win. */
function ends(part: Part, spots: Spot[], lines: Line[]): Point[] {
  const [x, y, w, h] = part.box;
  const wanted = KINDS[part.kind].ends;
  const onEdge = ([px, py]: Point): Point => {
    const [cx, cy] = [Math.max(x, Math.min(x + w, px)), Math.max(y, Math.min(y + h, py))];
    return [Math.round(cx), Math.round(cy)];
  };
  const long = (i: number) => lines.filter((l) => l.a === i || l.b === i).reduce((n, l) => n + l.path.length, 0);
  const places = spots
    .map((s, i) => ({ p: onEdge(s.at), part: s.part, long: long(i), i }))
    .filter((s) => s.part === part.id && s.long)
    .sort((a, b) => b.long - a.long)
    .filter(({ p }, i, all) => all.findIndex((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) < 6) === i);
  let found = places.map((s) => s.p);
  // Ink at a corner is what is left of a box that was drawn a little too small, unless two wires face each other there.
  const same = (a: number, b: number) => lines.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
  const corner = ([px, py]: Point) => (Math.min(px - x, x + w - px) < 0.2 * w && Math.min(py - y, y + h - py) < 0.2 * h ? 120 : 0);
  if (wanted === 2 && places.length > 2) {
    let best = found.slice(0, 2) as [Point, Point];
    let score = Number.NEGATIVE_INFINITY;
    for (const a of places)
      for (const b of places) {
        if (a === b) continue;
        const straight = Math.min(Math.abs(a.p[0] - b.p[0]), Math.abs(a.p[1] - b.p[1]));
        const apart = Math.max(Math.abs(a.p[0] - b.p[0]), Math.abs(a.p[1] - b.p[1]));
        const worth = apart - 2 * straight + Math.min(a.long, 20) + Math.min(b.long, 20) - (straight < 4 && Math.min(a.long, b.long) > 20 && !same(a.i, b.i) ? 0 : corner(a.p) + corner(b.p));
        if (worth > score) [score, best] = [worth, [a.p, b.p]];
      }
    found = best;
  }
  found = found.slice(0, wanted);
  // First end on top, or on the left.
  const [p, q] = found;
  const upright = wanted === 2 && p && q && Math.abs(p[1] - q[1]) >= Math.abs(p[0] - q[0]);
  found.sort((a, b) => (upright ? a[1] - b[1] : a[0] - b[0]));
  // An end without a wire goes to the free side, so a person can see that it is missing.
  const spare: Point[] =
    wanted === 1
      ? [[x + w, y + h / 2]]
      : wanted === 3
        ? [
            [x, y],
            [x + w / 2, y],
            [x + w, y],
          ]
        : h >= w
          ? [
              [x + w / 2, y],
              [x + w / 2, y + h],
            ]
          : [
              [x, y + h / 2],
              [x + w, y + h / 2],
            ];
  while (found.length < wanted) {
    const far = spare.map((p) => ({ p, d: Math.min(1e9, ...found.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))) })).sort((a, b) => b.d - a.d)[0]?.p as Point;
    found.push([Math.round(far[0]), Math.round(far[1])]);
  }
  return found;
}

/** Straightens lines that are nearly level or upright, so the picture stays calm. */
function square(path: Point[]): Point[] {
  const out = path.map((p) => [...p] as Point);
  for (let i = 1; i < out.length - 1; i++) {
    const [p, q, r] = [out[i - 1] as Point, out[i] as Point, out[i + 1] as Point];
    for (const n of [p, r]) {
      if (Math.abs(n[0] - q[0]) <= 3) q[0] = n[0];
      if (Math.abs(n[1] - q[1]) <= 3) q[1] = n[1];
    }
  }
  return out.filter((p, i) => !i || i === out.length - 1 || p[0] !== out[i - 1]?.[0] || p[1] !== out[i - 1]?.[1]);
}

/** Which part ends are joined by wires, as text that can be compared. */
export function joined(circuit: Pick<Circuit, "parts" | "wires">, touch = 7): Set<string> {
  const group = new Map<string, string>();
  const find = (k: string): string => (group.get(k) === k || !group.has(k) ? k : find(group.get(k) as string));
  const join = (a: string, b: string) => {
    for (const k of [a, b]) if (!group.has(k)) group.set(k, k);
    group.set(find(a), find(b));
  };
  const hit = (p: Point, path: Point[]) => path.some((q, i) => i > 0 && along(p, path[i - 1] as Point, q).gap <= touch);
  circuit.wires.forEach((w, i) => {
    join(`w${i}`, `w${i}`);
    for (const part of circuit.parts) part.ends.forEach((e, k) => hit(e, w.path) && join(`w${i}`, `${part.id}:${k}`));
    circuit.wires.forEach((v, j) => j !== i && [w.path[0], w.path.at(-1)].some((p) => p && hit(p, v.path)) && join(`w${i}`, `w${j}`));
  });
  const nets = new Map<string, string[]>();
  for (const k of group.keys()) if (k.startsWith("p") || k.includes(":")) nets.set(find(k), [...(nets.get(find(k)) ?? []), k]);
  return new Set([...nets.values()].filter((n) => n.length > 1).map((n) => n.sort().join(" ")));
}
