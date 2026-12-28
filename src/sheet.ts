import type { Box, Circuit, Kind, Part, Point, Wire } from "./circuit.ts";

/**
 * Draws schematics with a pen, stroke by stroke, and turns them into grey pixels like an old scan.
 * Used for the example drawings and for the test drawings behind the score.
 */
export type Stroke = { path: Point[]; width: number };

/** Plotter letters, on a grid 4 wide and 6 high. "/" lifts the pen. */
const LETTERS: Record<string, string> = {
  A: "06 20 46/14 34",
  B: "00 06 36 45 44 33 03/33 42 41 30 00",
  C: "41 30 10 01 05 16 36 45",
  D: "00 06 26 45 41 20 00",
  E: "40 00 06 46/03 33",
  F: "40 00 06/03 33",
  G: "41 30 10 01 05 16 36 45 43 23",
  H: "00 06/40 46/03 43",
  I: "20 26",
  J: "40 45 36 16 05",
  K: "00 06/40 03 46",
  L: "00 06 46",
  M: "06 00 23 40 46",
  N: "06 00 46 40",
  O: "10 01 05 16 36 45 41 30 10",
  P: "06 00 30 41 42 33 03",
  Q: "10 01 05 16 36 45 41 30 10/24 46",
  R: "06 00 30 41 42 33 03/23 46",
  S: "41 30 10 01 02 13 33 44 45 36 16 05",
  T: "00 40/20 26",
  U: "00 05 16 36 45 40",
  V: "00 26 40",
  W: "00 16 23 36 40",
  X: "00 46/40 06",
  Y: "00 23 40/23 26",
  Z: "00 40 06 46",
  "0": "10 01 05 16 36 45 41 30 10",
  "1": "11 20 26",
  "2": "01 10 30 41 42 06 46",
  "3": "00 40 22 32 43 45 36 16 05",
  "4": "36 30 04 44",
  "5": "40 00 03 33 44 45 36 06",
  "6": "40 20 02 05 16 36 45 44 33 03",
  "7": "00 40 16",
  "8": "10 01 02 13 33 44 45 36 16 05 04 13/33 42 41 30 10",
  "9": "06 26 44 41 30 10 01 02 13 43",
  "-": "13 33",
  "+": "13 33/22 24",
  ".": "25 26",
  "/": "06 40",
  "~": "03 12 23 34 43",
  ":": "21 22/24 25",
  ",": "25 17",
  "(": "30 22 24 36",
  ")": "10 22 24 16",
};

export class Sheet {
  readonly width: number;
  readonly height: number;
  readonly strokes: Stroke[] = [];
  readonly dots: { at: Point; radius: number }[] = [];
  readonly parts: Part[] = [];
  readonly wires: Wire[] = [];
  pen = 3;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  line(path: Point[], width = this.pen) {
    this.strokes.push({ path, width });
  }
  circle([x, y]: Point, radius: number, width = this.pen) {
    this.line(
      Array.from({ length: 33 }, (_, i) => [x + radius * Math.cos((i * Math.PI) / 16), y + radius * Math.sin((i * Math.PI) / 16)] as Point),
      width,
    );
  }
  rect(x: number, y: number, w: number, h: number, width = this.pen) {
    this.line(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y],
      ],
      width,
    );
  }
  text(words: string, x: number, y: number, size = 20, width = size / 9) {
    const unit = size / 6;
    [...words.toUpperCase()].forEach((letter, i) => {
      for (const part of LETTERS[letter]?.split("/") ?? [])
        this.line(
          part.split(" ").map((p) => [x + (i * 5.6 + Number(p[0])) * unit, y + Number(p[1]) * unit] as Point),
          width,
        );
    });
  }
  /** A wire. Dots mark the places where it joins others. */
  wire(...path: Point[]) {
    this.wires.push({ id: `w${this.wires.length + 1}`, path });
    this.line(path);
  }
  dot(x: number, y: number) {
    this.dots.push({ at: [x, y], radius: this.pen * 2.1 });
  }

  /** Puts a part with its top end at (x, y). It is 64 high; the motor is bigger. */
  part(kind: Kind, label: string, name: string, x: number, y: number, more: Partial<Part> = {}): Part {
    const at = (dx: number, dy: number): Point => [x + dx, y + dy];
    let box: Box = [x - 22, y, 44, 64];
    let ends: Point[] = [at(0, 0), at(0, 64)];
    const stubs = (top: number, bottom: number) => {
      this.line([at(0, 0), at(0, top)]);
      this.line([at(0, bottom), at(0, 64)]);
    };
    if (/^(button|switch|contact)/.test(kind)) {
      stubs(16, 48);
      if (kind.endsWith("no")) this.line([at(0, 48), at(-17, 14)]);
      else {
        this.line([at(0, 16), at(15, 16)]);
        this.line([at(0, 48), at(13, 10)]);
      }
      const hand = kind.endsWith("no") ? -9 : 6;
      if (!kind.startsWith("contact")) {
        for (const from of [hand - 2, hand - 14, hand - 26]) if (from - 7 > -38) this.line([at(from, 31), at(from - 7, 31)], 2);
        if (kind.startsWith("button")) this.line([at(-28, 20), at(-36, 20), at(-36, 42), at(-28, 42)]);
        else this.line([at(-36, 20), at(-36, 31), at(-28, 42)]);
        box = [x - 42, y, 62, 64];
      }
    } else if (kind === "coil" || kind === "timer") {
      stubs(16, 48);
      this.rect(x - 24, y + 16, 48, 32);
      if (kind === "timer") {
        this.rect(x - 40, y + 16, 16, 32);
        this.line([at(-40, 16), at(-24, 48)], 2);
        this.line([at(-24, 16), at(-40, 48)], 2);
      }
      box = kind === "timer" ? [x - 44, y, 72, 64] : [x - 28, y, 56, 64];
    } else if (kind === "lamp") {
      stubs(15, 49);
      this.circle(at(0, 32), 17);
      this.line([at(-12, 20), at(12, 44)], 2);
      this.line([at(12, 20), at(-12, 44)], 2);
    } else if (kind === "fuse") {
      this.line([at(0, 0), at(0, 64)]);
      this.rect(x - 9, y + 10, 18, 44);
    } else if (kind === "link") {
      this.line([at(0, 0), at(0, 20), at(12, 20), at(12, 44), at(0, 44), at(0, 64)]);
      this.rect(x - 16, y + 8, 36, 48, 2);
    } else if (kind === "load") {
      stubs(16, 48);
      this.line([at(-18, 16), at(18, 16), at(18, 34)]);
      this.line([at(18, 34), at(0, 48), at(-18, 34), at(-18, 16)]);
    } else if (kind === "supply") {
      ends = [at(0, 0)];
      this.circle(at(-9, 0), 6);
      box = [x - 20, y - 12, 20, 24];
    } else if (kind === "motor") {
      this.circle(at(0, 70), 54);
      this.line([at(-60, 0), at(-60, 14), at(-34, 28)]);
      this.line([at(0, 0), at(0, 16)]);
      this.line([at(60, 0), at(60, 14), at(34, 28)]);
      this.text("M", x - 12, y + 44, 28, 3);
      this.text("3~", x - 13, y + 84, 18, 2);
      ends = [at(-60, 0), at(0, 0), at(60, 0)];
      box = [x - 66, y, 132, 128];
    }
    const part: Part = { id: `p${this.parts.length + 1}`, kind, label, name, box, ends, ...more };
    this.parts.push(part);
    return part;
  }

  /** Parts one above the other on a straight wire from `from` to `to`. */
  column(x: number, from: number, to: number, ...items: [y: number, kind: Kind, label: string, name: string, more?: Partial<Part>][]) {
    let y = from;
    for (const [top, kind, label, name, more] of items) {
      const part = this.part(kind, label, name, x, top, more);
      if (top > y) this.wire([x, y], [x, top]);
      this.text(label, x + 30, top + (kind === "motor" ? 60 : 22), 20);
      y = (part.ends[1] as Point)[1];
    }
    if (to > y) this.wire([x, y], [x, to]);
  }

  circuit(name: string): Circuit {
    return { name, width: this.width, height: this.height, parts: this.parts, wires: this.wires };
  }
}

/** The same numbers every time for the same seed. */
export function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Wear = { seed: number; tilt: number; noise: number; fade: number; gaps: number; blur: number };
export type Gray = { width: number; height: number; data: Uint8Array };

/** Moves a place the way a crooked scan does: turned around the middle of the sheet. */
export const tilted = ([x, y]: Point, { width, height }: { width: number; height: number }, degrees: number): Point => {
  const [a, cx, cy] = [(degrees * Math.PI) / 180, width / 2, height / 2];
  return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
};

/** Draws the sheet into grey pixels: 255 is paper, 0 is ink. */
export function raster(sheet: Sheet, wear: Wear): Gray {
  const { width, height } = sheet;
  const ink = new Float32Array(width * height);
  const random = dice(wear.seed);
  const spot = (a: Point, b: Point, radius: number, strength: number) => {
    const soft = 0.5 + wear.blur;
    const reach = radius + soft + 1;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = dx * dx + dy * dy || 1;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1]) - reach)); y <= Math.min(height - 1, Math.max(a[1], b[1]) + reach); y++)
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0]) - reach)); x <= Math.min(width - 1, Math.max(a[0], b[0]) + reach); x++) {
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / long));
        const d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
        const cover = Math.max(0, Math.min(1, (radius - d) / (2 * soft) + 0.5)) * strength;
        const i = y * width + x;
        if (cover > (ink[i] as number)) ink[i] = cover;
      }
  };
  const move = (p: Point) => tilted(p, sheet, wear.tilt);
  for (const { path, width: pen } of sheet.strokes)
    for (let i = 1; i < path.length; i++) {
      const strength = 1 - wear.fade * random();
      const [a, b] = [move(path[i - 1] as Point), move(path[i] as Point)];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // The pen skipped here and there.
      if (long > 60 && random() < wear.gaps) {
        const at = 0.3 + 0.4 * random();
        const half = (1.5 + 2 * random()) / long;
        const mix = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        spot(a, mix(at - half), pen / 2, strength);
        spot(mix(at + half), b, pen / 2, strength);
      } else spot(a, b, pen / 2, strength);
    }
  for (const { at, radius } of sheet.dots) spot(move(at), move(at), radius, 1);
  // Dust.
  for (let i = wear.noise * 400; i > 0; i--) {
    const p: Point = [random() * width, random() * height];
    spot(p, [p[0] + random() * 3, p[1] + random() * 3], 0.4 + random() * 0.8, 0.3 + 0.6 * random());
  }
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    const paper = 244 - wear.noise * 16 * random();
    data[i] = Math.max(0, Math.min(255, paper - (ink[i] as number) * (paper - 30)));
  }
  return { width, height, data };
}
