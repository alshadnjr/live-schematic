import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { type Box, type Circuit, doubts, mistakes, type Point } from "./circuit.ts";
import { EXAMPLES, turned } from "./score.ts";
import { raster } from "./sheet.ts";
import { joined, trace } from "./trace.ts";

/** Draws the example sheets, ages them like old scans, and reads the wires back from the pixels. */
const folder = new URL("../examples/", import.meta.url);
mkdirSync(folder, { recursive: true });
for (const { id, name, draw, wear } of EXAMPLES) {
  const sheet = draw();
  const { width, height, data } = raster(sheet, wear);
  const file = new URL(`${id}.webp`, folder);
  await sharp(data, { raw: { width, height, channels: 1 } })
    .toColourspace("srgb")
    .webp({ quality: 70, effort: 6 })
    .toFile(fileURLToPath(file));
  // Read the saved picture, because that is what everyone else will read.
  const picture = await sharp(readFileSync(file)).greyscale().raw().toBuffer();
  const read = trace({ width, height, data: picture }, turned(sheet, wear.tilt));
  const [truth, got] = [joined(sheet), joined(read)];
  const near = ([x, y]: Point): Point => [Math.round(x), Math.round(y)];
  const circuit: Circuit = {
    name,
    width,
    height,
    parts: read.parts.map((p) => ({ ...p, box: p.box.map(Math.round) as Box, ends: p.ends.map(near) })),
    wires: read.wires.map((w) => ({ ...w, path: w.path.map(near) })),
  };
  const wrong = [...[...truth].filter((net) => !got.has(net)), ...mistakes(circuit), ...doubts(circuit).map((d) => d.text)];
  if (wrong.length || got.size !== truth.size) throw new Error(`${id}: ${wrong.join(" ")}`);
  writeFileSync(new URL(`${id}.json`, folder), `${JSON.stringify(circuit)}\n`);
  console.log(`${id}: ${circuit.parts.length} parts, ${circuit.wires.length} wires, ${truth.size} connections, all right.`);
}
