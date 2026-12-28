import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import type { Box, Circuit } from "../src/circuit.ts";
import { EXAMPLES, randomDrawing, randomWear } from "../src/drawings.ts";
import { fill } from "../src/read.ts";
import { scoreWires, turned } from "../src/score.ts";
import { raster } from "../src/sheet.ts";
import { ink, joined, simplify, thin, trace } from "../src/trace.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);
const cli = (...args: string[]) =>
  run(process.execPath, [join(root, "dist/node/cli.js"), ...args], { cwd: root }).then(
    (r) => ({ code: 0, ...r }),
    (e) => e as { code: number; stdout: string; stderr: string },
  );

for (const { id, draw } of EXAMPLES)
  test(`${id}: the wires read from the picture are the wires that were drawn`, async () => {
    const saved: Circuit = JSON.parse(readFileSync(join(root, `examples/${id}.json`), "utf8"));
    const { data, info } = await sharp(join(root, `examples/${id}.webp`))
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const read = trace({ width: info.width, height: info.height, data }, fill(saved.parts, info.width, info.height));
    const truth = joined(draw());
    assert.deepEqual([...joined(read)].sort(), [...truth].sort());
    assert.deepEqual([...joined(saved)].sort(), [...truth].sort());
  });

test("random worn drawings are read well", () => {
  const score = scoreWires(1, 24);
  assert.ok(score.right / score.connections > 0.98, JSON.stringify(score));
});

test("an empty or black picture gives no wires and no crash", () => {
  for (const shade of [0, 128, 255]) {
    const data = new Uint8Array(200 * 100).fill(shade);
    const { wires } = trace({ width: 200, height: 100, data }, fill([{ kind: "lamp", label: "H", name: "Lamp", box: [50, 20, 30, 40] }], 200, 100));
    assert.equal(wires.length, 0);
  }
});

test("small tools", () => {
  assert.deepEqual(
    simplify(
      [
        [0, 0],
        [5, 0.2],
        [10, 0],
      ],
      1,
    ),
    [
      [0, 0],
      [10, 0],
    ],
  );
  const bar = new Uint8Array(30 * 9);
  for (let y = 3; y < 6; y++) for (let x = 3; x < 27; x++) bar[y * 30 + x] = 1;
  const bones = thin(bar, 30);
  assert.ok(bones.reduce((a, b) => a + b, 0) <= 24);
  const data = new Uint8Array(900).fill(255);
  for (let x = 5; x < 25; x++) data[15 * 30 + x] = 0;
  assert.equal(
    ink({ width: 30, height: 30, data }).reduce((a, b) => a + b, 0),
    20,
  );
});

test("a list of parts is checked before it is used", () => {
  assert.throws(() => fill("x", 10, 10), /must be a list/);
  assert.throws(() => fill([{ kind: "toString", box: [0, 0, 1, 1] }], 10, 10), /kind must be/);
  assert.throws(() => fill([{ kind: "lamp", box: [0, 0, 1] }], 10, 10), /box must be/);
  const [part] = fill([{ kind: "timer", label: " ", name: "", box: [-5, -5, 9999, 40], volts: 1e9, seconds: null }], 300, 200);
  assert.deepEqual([part?.label, part?.name, part?.volts, part?.seconds, part?.box], ["?", "Timer coil", 1000, 3, [0, 0, 300, 40]]);
});

test("command: trace, check, ask and find", async () => {
  const folder = mkdtempSync(join(tmpdir(), "live-schematic-"));
  try {
    const parts = join(folder, "parts.json");
    const out = join(folder, "out.json");
    const saved: Circuit = JSON.parse(readFileSync(join(root, "examples/motor-starter.json"), "utf8"));
    writeFileSync(parts, JSON.stringify(saved.parts.map(({ id: _, ends: __, ...p }) => p)));
    const traced = await cli("trace", "examples/motor-starter.webp", parts, "-o", out);
    assert.match(traced.stdout, /24 parts and 33 wires/);
    assert.match((await cli("check", out)).stdout, /Nothing looks wrong/);
    assert.match((await cli("ask", out, "why won't the motor start?")).stdout, /Press the start button S1/);
    assert.match((await cli("ask", out, "motor", "--press", "S1")).stdout, /is running/);
    assert.match((await cli("ask", "examples/conveyor.json", "motor", "--press", "S1", "--wait", "5")).stdout, /is running/);
    const first = JSON.parse((await cli("find", out, "--load", "M1", "--json")).stdout);
    assert.match(first.question, /^Is /);
    assert.ok(first.suspects.length > 20);
    assert.match((await cli("find", out, "--load", "M1", "--answers", "no,no,no,no,no,no,no,no")).stdout, /^Check |No single fault|Press/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("command: mistakes give one clear line and exit code 1", async () => {
  for (const [args, text] of [
    [["check", "missing.json"], /Can't open missing.json/],
    [["check", "README.md"], /not valid JSON/],
    [["check", "package.json"], /not a Live Schematic file/],
    [["ask", "examples/gate.json", "hello"], /Which part do you mean/],
    [["ask", "examples/gate.json", "motor", "--press", "S7"], /No part called S7/],
    [["find", "examples/gate.json", "--load", "M1", "--symptom", "sad"], /symptom must be one of/],
    [["find", "examples/gate.json", "--load", "M1", "--answers", "maybe"], /yes or no/],
    [["trace", "README.md", "examples/gate.json"], /Can't read README.md as a picture/],
    [["dance", "examples/gate.json"], /no command "dance"/],
    [["check", "--wrong"], /wrong/],
  ] as const) {
    const { code, stderr } = await cli(...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(stderr, text);
    assert.doesNotMatch(stderr, /\n\s+at /);
  }
  assert.equal((await cli("--help")).code, 0);
});

test("a wire near the corner of a tight box wins over a speck of dirt", () => {
  const [sheet, wear] = [randomDrawing(77123), randomWear(77123)];
  const parts = turned(sheet, wear.tilt).map((p) => (p.label === "S1" ? { ...p, box: [1164, 314, 46, 40] as Box } : p));
  const read = trace(raster(sheet, wear), parts);
  assert.deepEqual(joined(read), joined(sheet));
});
