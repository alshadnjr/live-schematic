import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { type Circuit, doubts, mistakes } from "./circuit.ts";
import { EXAMPLES, follow, turned } from "./score.ts";

/** Draws the example sheets, ages them like old scans, and reads the wires back from the pixels. */
const folder = new URL("../examples/", import.meta.url);
mkdirSync(folder, { recursive: true });
for (const { id, name, draw, wear } of EXAMPLES) {
  const sheet = draw();
  const { picture, read, total, right, extra } = follow(sheet, wear, turned(sheet, wear.tilt));
  const round = (v: number) => Math.round(v);
  const circuit: Circuit = {
    name,
    width: picture.width,
    height: picture.height,
    parts: read.parts.map((p) => ({ ...p, box: p.box.map(round) as typeof p.box, ends: p.ends.map(([x, y]) => [round(x), round(y)]) })),
    wires: read.wires.map((w) => ({ ...w, path: w.path.map(([x, y]) => [round(x), round(y)]) })),
  };
  const wrong = [...mistakes(circuit), ...doubts(circuit).map((d) => d.text)];
  if (right !== total || extra || wrong.length) throw new Error(`${id}: ${right} of ${total} connections, ${wrong.join(" ")}`);
  writeFileSync(new URL(`${id}.json`, folder), `${JSON.stringify(circuit)}\n`);
  await sharp(picture.data, { raw: { width: picture.width, height: picture.height, channels: 1 } })
    .toColourspace("b-w")
    .png({ compressionLevel: 9 })
    .toFile(new URL(`${id}.png`, folder).pathname);
  console.log(`${id}: ${circuit.parts.length} parts, ${circuit.wires.length} wires, ${total} connections, all right.`);
}
