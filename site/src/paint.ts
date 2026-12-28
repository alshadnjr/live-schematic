import { isHand, isLoad, type Part, type Point, restsClosed } from "../../src/circuit.ts";
import type { Sim } from "../../src/sim.ts";
import { calm, tint } from "./dom.ts";

/** Turns a grey scan into ink on clear paper, so that it takes the colours of the page. */
export function inkOf(picture: CanvasImageSource, width: number, height: number, colour: string): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return canvas;
  g.drawImage(picture, 0, 0, width, height);
  const image = g.getImageData(0, 0, width, height);
  // A photo is darker on one side. A tiny, blurred copy says how bright the paper is around every place.
  const [sw, sh] = [Math.max(2, Math.round(width / 40)), Math.max(2, Math.round(height / 40))];
  const small = Object.assign(document.createElement("canvas"), { width: sw, height: sh });
  const s = small.getContext("2d") as CanvasRenderingContext2D;
  s.imageSmoothingQuality = "high";
  s.drawImage(canvas, 0, 0, sw, sh);
  g.imageSmoothingQuality = "high";
  g.drawImage(small, 0, 0, width, height);
  const paper = g.getImageData(0, 0, width, height).data;
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const light = Math.max(40, paper[i] as number);
    data[i + 3] = Math.max(0, Math.min(255, ((light * 0.9 - (data[i] as number)) / (light * 0.5)) * 255));
  }
  g.putImageData(image, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = colour;
  g.fillRect(0, 0, width, height);
  return canvas;
}

export type Look = {
  /** Hide the current, because on a real machine you can't see it either. */
  blind?: boolean;
  /** Edges of the net to underline. */
  path?: number[];
  /** Ids of parts and wires that could be the broken one. */
  suspects?: Set<string>;
  probe?: { at: Point; to: Point; text: string } | null;
  chosen?: string | null;
  /** Show every part and where its wires meet it. */
  reading?: boolean;
  /** A box or wire that is being drawn. */
  draft?: { box?: [number, number, number, number]; from?: Point; to?: Point } | null;
};

const smooth = (from: number, to: number, rate: number, dt: number) => (calm ? to : from + (to - from) * (1 - Math.exp(-rate * dt)));

/** Draws everything that happens on top of the paper. All places are pixels of the drawing. */
export class Painter {
  private moved = new Map<string, number>();
  private angle = new Map<string, number>();
  private last = 0;
  /** Nothing moves, so nothing has to be drawn again. */
  still = true;

  draw(g: CanvasRenderingContext2D, sim: Sim, time: number, look: Look = {}) {
    const { paper, ink, live, mark } = tint();
    const dt = Math.min(0.1, time - this.last);
    this.last = time;
    this.still = true;
    const { edges } = sim.net;
    const thick = Math.max(3.5, sim.circuit.width / 400);
    const volts = sim.volts.map(([re, im]) => Math.hypot(re, im));
    const hot = (node: number) => !look.blind && (volts[node] ?? 0) > 10;
    g.lineCap = g.lineJoin = "round";
    const stroke = (path: Point[], colour: string, width: number) => {
      g.beginPath();
      for (const [x, y] of path) g.lineTo(x, y);
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.stroke();
    };
    const straight = (part: Part): Point[] => part.ends;

    g.globalAlpha = 0.22;
    for (const i of look.path ?? []) {
      const e = edges[i];
      if (e) stroke(e.wire?.path ?? straight(e.part as Part), ink, thick * 4.5);
    }
    if (look.suspects) {
      g.globalAlpha = 0.3;
      for (const e of edges) if (look.suspects.has(e.wire?.id ?? e.part?.id ?? "")) stroke(e.wire?.path ?? straight(e.part as Part), mark, thick * 5);
      for (const part of sim.circuit.parts)
        if (look.suspects.has(part.id)) {
          g.fillStyle = mark;
          g.fillRect(...part.box);
        }
    }
    g.globalAlpha = 1;

    // Contacts that moved. A piece of paper covers the printed one, and the arm turns on top of it.
    for (const part of sim.circuit.parts) {
      if (!isHand(part.kind) && !part.kind.startsWith("contact")) continue;
      const now = look.blind ? restsClosed(part.kind) : sim.expected(part);
      const goal = now === restsClosed(part.kind) ? 0 : 1;
      const was = this.moved.get(part.id) ?? 0;
      const share = Math.abs(goal - was) < 0.01 ? goal : smooth(was, goal, 22, dt);
      this.moved.set(part.id, share);
      if (share !== goal) this.still = false;
      if (!share) continue;
      const [a, b] = part.ends as [Point, Point];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const u: Point = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
      const at = (along: number, aside: number): Point => [a[0] + u[0] * long * along - u[1] * long * aside, a[1] + u[1] * long * along + u[0] * long * aside];
      g.beginPath();
      for (const p of [at(0.18, -0.32), at(0.82, -0.32), at(0.82, 0.32), at(0.18, 0.32)]) g.lineTo(...p);
      g.fillStyle = paper;
      g.fill();
      const open = restsClosed(part.kind) ? share : 1 - share;
      stroke([a, at(0.26, 0)], ink, thick * 0.8);
      stroke([b, at(0.76, 0)], ink, thick * 0.8);
      stroke([at(0.76, 0), at(0.76 - 0.52 * Math.cos(open * 0.55), 0.52 * Math.sin(open * 0.55))], ink, thick * 0.8);
    }

    // Everything under voltage gets a line. Where current really flows, the line moves.
    for (const e of edges) {
      const part = e.part;
      if (part && (isLoad(part.kind) || !sim.closed(part))) continue;
      const wire = e.wire && !sim.faults.has(e.wire.id) ? e.wire.path : part && !sim.faults.has(part.id) ? straight(part) : part ? straight(part) : null;
      if (wire && hot(e.a) && hot(e.b)) stroke(wire, live, thick);
    }
    if (!look.blind) {
      g.setLineDash([thick * 1.2, thick * 4]);
      edges.forEach((e, i) => {
        const way = sim.flow[i];
        if (!way || (e.part && isLoad(e.part.kind))) return;
        this.still = false;
        g.lineDashOffset = calm ? 0 : -way * time * thick * 14;
        const cold = !hot(e.a) || !hot(e.b);
        if (cold) stroke(e.wire?.path ?? straight(e.part as Part), live, thick * 0.9);
        else stroke(e.wire?.path ?? straight(e.part as Part), paper, thick * 0.5);
      });
      g.setLineDash([]);
      for (const part of sim.circuit.parts) if (isLoad(part.kind)) this.load(g, sim, part, time, dt, thick, live, paper);
    }

    for (const [id, fault] of look.blind ? [] : sim.faults) {
      const part = sim.circuit.parts.find((p) => p.id === id);
      const path = edges.find((e) => e.wire?.id === id)?.wire?.path;
      const [x, y] = part ? middle(part) : path ? half(path) : [0, 0];
      const r = thick * 4.5;
      if (fault === "stuck") stroke((part as Part).ends, mark, thick * 2.2);
      stroke(
        [
          [x - r, y - r],
          [x + r, y + r],
        ],
        paper,
        thick * 3.4,
      );
      stroke(
        [
          [x + r, y - r],
          [x - r, y + r],
        ],
        paper,
        thick * 3.4,
      );
      stroke(
        [
          [x - r, y - r],
          [x + r, y + r],
        ],
        mark,
        thick * 1.7,
      );
      stroke(
        [
          [x + r, y - r],
          [x - r, y + r],
        ],
        mark,
        thick * 1.7,
      );
    }
    for (const id of look.blind ? [] : sim.blown) {
      const part = sim.circuit.parts.find((p) => p.id === id) as Part;
      g.fillStyle = mark;
      g.fillRect(...part.box);
    }

    if (look.reading) {
      for (const part of sim.circuit.parts) {
        const mine = part.id === look.chosen;
        g.strokeStyle = mine ? live : mark;
        g.lineWidth = thick * (mine ? 0.9 : 0.4);
        g.strokeRect(...part.box);
        for (const p of part.ends) {
          g.beginPath();
          g.arc(p[0], p[1], thick * 1.2, 0, 7);
          g.fillStyle = mine ? live : mark;
          g.fill();
        }
      }
      g.globalAlpha = 0.55;
      for (const e of edges) if (e.wire) stroke(e.wire.path, look.chosen === e.wire.id ? live : mark, thick * 0.8);
      g.globalAlpha = 1;
    } else if (look.chosen) {
      const part = sim.circuit.parts.find((p) => p.id === look.chosen);
      if (part) {
        const [x, y, w, h] = part.box;
        g.strokeStyle = ink;
        g.lineWidth = thick * 0.5;
        g.strokeRect(x - 6, y - 6, w + 12, h + 12);
      }
    }
    if (look.draft?.box) {
      g.strokeStyle = live;
      g.lineWidth = thick * 0.7;
      g.strokeRect(...look.draft.box);
    }
    if (look.draft?.from) {
      g.beginPath();
      g.arc(...look.draft.from, thick * 2.4, 0, 7);
      g.fillStyle = live;
      g.fill();
      if (look.draft.to) stroke([look.draft.from, look.draft.to], live, thick);
    }
    if (look.probe) this.probe(g, look.probe, thick, ink, paper, sim.circuit.width);
  }

  private load(g: CanvasRenderingContext2D, sim: Sim, part: Part, time: number, dt: number, thick: number, live: string, paper: string) {
    const on = sim.working.has(part.id);
    const [cx, cy] = middle(part);
    const r = Math.min(part.box[2], part.box[3]) / 2;
    const counting = sim.counting(part);
    if (!on) return;
    this.still = false;
    g.strokeStyle = g.fillStyle = live;
    if (part.kind === "motor") {
      const turn = ((this.angle.get(part.id) ?? 0) + (calm ? 0 : dt * 5 * (sim.turning.get(part.id) ?? 1))) % (Math.PI * 2);
      this.angle.set(part.id, turn);
      const y = part.box[1] + part.box[3] - part.box[2] * 0.41 - 4;
      g.lineWidth = thick * 1.6;
      const way = sim.turning.get(part.id) ?? 1;
      for (let i = 0; i < 3; i++) {
        const from = turn + (i * Math.PI * 2) / 3;
        g.beginPath();
        g.arc(cx, y, part.box[2] * 0.5, from, from + 1.2);
        g.stroke();
        // An arrow head says which way it turns.
        const tip = way > 0 ? from + 1.2 : from;
        const [x1, y1] = [cx + Math.cos(tip) * part.box[2] * 0.5, y + Math.sin(tip) * part.box[2] * 0.5];
        const ahead = tip + (Math.PI / 2) * way;
        g.beginPath();
        for (const spin of [0, 2.3, -2.3]) g.lineTo(x1 + Math.cos(ahead + spin) * thick * 3.4, y1 + Math.sin(ahead + spin) * thick * 3.4);
        g.closePath();
        g.fill();
      }
      return;
    }
    if (part.kind === "lamp") {
      g.globalAlpha = 0.55;
      g.beginPath();
      g.arc(cx, cy, r * 0.8, 0, 7);
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = thick * 0.8;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r * 1.1, cy + Math.sin(a) * r * 1.1);
        g.lineTo(cx + Math.cos(a) * r * 1.55, cy + Math.sin(a) * r * 1.55);
        g.stroke();
      }
      return;
    }
    if (part.kind === "load") {
      g.lineWidth = thick * 0.8;
      for (let i = 0; i < 3; i++) {
        const share = calm ? (i + 1) / 3 : (time * 1.4 + i / 3) % 1;
        g.globalAlpha = 1 - share * 0.8;
        for (const side of [0, Math.PI]) {
          g.beginPath();
          g.arc(cx, cy, r * (1 + share), side - 0.6, side + 0.6);
          g.stroke();
        }
      }
      g.globalAlpha = 1;
      return;
    }
    // A coil: the block fills up. A timer fills while it counts.
    const [x, y, w, h] = part.box;
    const share = counting === null ? 1 : counting / (part.seconds || 1);
    g.globalAlpha = 0.62;
    const [top, tall] = [y + h * 0.27, h * 0.46];
    g.fillRect(x + w * 0.1, top + tall * (1 - share), w * 0.8, tall * share);
    g.globalAlpha = 1;
    if (counting !== null) {
      const words = `${Math.max(1, Math.ceil((part.seconds ?? 3) - counting))} s`;
      g.font = `700 ${h * 0.4}px "National Park Variable", sans-serif`;
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.lineWidth = thick * 2;
      g.strokeStyle = paper;
      g.strokeText(words, x - 10, cy);
      g.fillText(words, x - 10, cy);
    }
  }

  private probe(g: CanvasRenderingContext2D, { at, to, text }: NonNullable<Look["probe"]>, thick: number, ink: string, paper: string, width: number) {
    g.setLineDash([thick * 2, thick * 2]);
    g.strokeStyle = ink;
    g.lineWidth = thick * 0.6;
    g.beginPath();
    g.moveTo(...at);
    g.quadraticCurveTo((at[0] + to[0]) / 2, Math.max(at[1], to[1]) + 60, to[0], to[1]);
    g.stroke();
    g.setLineDash([]);
    for (const p of [at, to]) {
      g.beginPath();
      g.arc(p[0], p[1], thick * 3, 0, 7);
      g.lineWidth = thick * 1.3;
      g.stroke();
    }
    const size = width / 38;
    g.font = `700 ${size}px "National Park Variable", sans-serif`;
    g.textAlign = "left";
    g.textBaseline = "middle";
    const wide = g.measureText(text).width + size;
    const x = Math.min(width - wide - 10, at[0] + thick * 6);
    g.fillStyle = ink;
    g.fillRect(x, at[1] - size * 0.8, wide, size * 1.6);
    g.fillStyle = paper;
    g.fillText(text, x + size / 2, at[1] + size * 0.06);
  }
}

export const middle = ({ box: [x, y, w, h] }: Part): Point => [x + w / 2, y + h / 2];
/** The place halfway along a wire. */
export function half(path: Point[]): Point {
  const total = path.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - (path[i - 1] as Point)[0], p[1] - (path[i - 1] as Point)[1]) : 0), 0);
  let left = total / 2;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1] as Point, path[i] as Point];
    const step = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (step >= left) return [a[0] + ((b[0] - a[0]) * left) / (step || 1), a[1] + ((b[1] - a[1]) * left) / (step || 1)];
    left -= step;
  }
  return path[0] as Point;
}
