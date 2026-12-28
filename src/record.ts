import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { Circuit } from "./circuit.ts";
import { EXAMPLES, FRESH, scoreFaults, scoreWires, type WireScore } from "./score.ts";

/** Runs both tests and writes the results that the website and the README show. `--check` compares instead of writing. */
const DRAWINGS = 500;
const file = new URL("../site/src/score.json", import.meta.url);

if (isMainThread) {
  const jobs = Math.min(availableParallelism(), 8);
  const step = Math.ceil(DRAWINGS / jobs);
  const pieces = Array.from({ length: jobs }, (_, i) => [FRESH + i * step, Math.min(step, DRAWINGS - i * step)]).filter(([, n]) => (n as number) > 0);
  const done = await Promise.all(
    pieces.map((piece) => new Promise<WireScore>((resolve, reject) => new Worker(new URL(import.meta.url), { workerData: piece }).once("message", resolve).once("error", reject))),
  );
  const wires = done.reduce((a, b) => ({
    drawings: a.drawings + b.drawings,
    perfect: a.perfect + b.perfect,
    connections: a.connections + b.connections,
    right: a.right + b.right,
    wrong: a.wrong + b.wrong,
  }));
  const finder = EXAMPLES.map(({ id }) => {
    const circuit: Circuit = JSON.parse(readFileSync(new URL(`../examples/${id}.json`, import.meta.url), "utf8"));
    return scoreFaults(circuit, id, circuit.parts.find((p) => p.kind === "motor") as Circuit["parts"][number]);
  });
  const text = `${JSON.stringify({ wires, finder }, null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(file, "utf8") !== text) {
      console.error(`The recorded score is out of date. Run "npm run score".\n${text}`);
      process.exit(1);
    }
    console.log("The recorded score is right.");
  } else {
    writeFileSync(file, text);
    console.log(text);
  }
} else {
  const [from, count] = workerData as [number, number];
  parentPort?.postMessage(scoreWires(from, count));
}
