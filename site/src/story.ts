import type { Part, Point } from "../../src/circuit.ts";
import { Sim, STEP } from "../../src/sim.ts";
import type { Drawing } from "./bench.ts";
import { calm, tint } from "./dom.ts";
import { inkOf, Painter } from "./paint.ts";

/** The first part of a line, as far as `share`. */
function begin(path: Point[], share: number): Point[] {
  const steps = path.slice(1).map((p, i) => Math.hypot(p[0] - (path[i] as Point)[0], p[1] - (path[i] as Point)[1]));
  let left = steps.reduce((a, b) => a + b, 0) * share;
  const out = path.slice(0, 1);
  for (const [i, step] of steps.entries()) {
    const [a, b] = [path[i] as Point, path[i + 1] as Point];
    if (step >= left) return [...out, [a[0] + ((b[0] - a[0]) * left) / (step || 1), a[1] + ((b[1] - a[1]) * left) / (step || 1)]];
    out.push(b);
    left -= step;
  }
  return out;
}
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** The same drawing in four stages: paper, parts, wires, power. The scroll moves it from one to the next. */
export class Story {
  progress = 0;
  private sim: Sim;
  private painter = new Painter();
  private ink!: HTMLCanvasElement;
  private request = 0;
  private seen = false;
  private last = 0;
  private spare = 0;
  private canvas: HTMLCanvasElement;
  private drawing: Drawing;

  constructor(canvas: HTMLCanvasElement, drawing: Drawing) {
    this.canvas = canvas;
    this.drawing = drawing;
    this.sim = new Sim(drawing.circuit);
    this.retint();
    new IntersectionObserver(([e]) => {
      this.seen = Boolean(e?.isIntersecting);
      this.go();
    }).observe(canvas);
    new ResizeObserver(() => {
      const ratio = Math.min(devicePixelRatio, 2);
      canvas.width = Math.min(2200, canvas.clientWidth * ratio);
      canvas.height = (canvas.width * canvas.clientHeight) / Math.max(1, canvas.clientWidth);
      this.go();
    }).observe(canvas);
  }
  retint() {
    const { circuit, picture } = this.drawing;
    this.ink = inkOf(picture, circuit.width, circuit.height, tint().ink);
    this.go();
  }
  move(progress: number) {
    this.progress = progress;
    const on = progress > 0.78;
    if (on !== this.sim.on.size > 0 && on !== this.sim.held.has("S1")) {
      if (on) this.sim.held.add("S1");
      else this.sim.reset();
      this.sim.solve();
    }
    this.go();
  }
  private go() {
    if (this.seen && !this.request) this.request = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.request = 0;
    const time = now / 1000;
    this.spare = Math.min(0.2, this.spare + time - this.last);
    this.last = time;
    for (; this.spare > STEP; this.spare -= STEP) this.sim.step();
    const g = this.canvas.getContext("2d");
    if (!g) return;
    const { circuit } = this.drawing;
    const { ink, mark, paper } = tint();
    const p = this.progress;
    // A small screen shows the busy half of the sheet, large enough to read.
    const near = this.canvas.clientWidth < 620;
    const [x, y, w] = near ? [395, 270, 900] : [40, 40, circuit.width - 80];
    const scale = this.canvas.width / w;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
    g.globalAlpha = 1 - 0.45 * clamp((p - 0.22) / 0.1) + 0.45 * clamp((p - 0.74) / 0.08);
    g.drawImage(this.ink, 0, 0);
    g.globalAlpha = 1;

    const away = 1 - clamp((p - 0.74) / 0.07);
    const parts = clamp((p - 0.24) / 0.2) * (circuit.parts.length + 3);
    const order = [...circuit.parts].sort((a, b) => a.box[0] - b.box[0]);
    if (away > 0 && p > 0.24) {
      g.lineJoin = g.lineCap = "round";
      g.font = '650 24px "National Park Variable", sans-serif';
      order.forEach((part: Part, i) => {
        const share = clamp((parts - i) / 3);
        if (!share) return;
        const [bx, by, bw, bh] = part.box;
        const grow = 1 + (1 - share) * 0.7;
        g.globalAlpha = share * away;
        g.strokeStyle = mark;
        g.lineWidth = 3.5;
        g.strokeRect(bx + (bw * (1 - grow)) / 2, by + (bh * (1 - grow)) / 2, bw * grow, bh * grow);
      });
      const wires = this.sim.net.edges.filter((e) => e.wire);
      const drawn = clamp((p - 0.49) / 0.22) * (wires.length + 8);
      wires.forEach((e, i) => {
        const share = clamp((drawn - i) / 8);
        if (!share) return;
        const path = begin(e.wire?.path as Point[], share);
        g.globalAlpha = away;
        for (const [colour, width] of [
          [paper, 11],
          [ink, 6],
        ] as const) {
          g.beginPath();
          for (const q of path) g.lineTo(...q);
          g.strokeStyle = colour;
          g.lineWidth = width;
          g.stroke();
        }
      });
      g.globalAlpha = 1;
    }
    if (p > 0.76) {
      this.painter.draw(g, this.sim, time);
      if (!calm || !this.sim.on.size) this.go();
    }
  };
}
