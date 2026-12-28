#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Circuit, doubts, isLoad, KINDS, mistakes, type Part } from "./circuit.ts";
import { Finder, SYMPTOM, type Symptom } from "./find.ts";
import { fill } from "./read.ts";
import { Sim } from "./sim.ts";
import { asked, called, capital, list, why } from "./why.ts";

const HELP = `live-schematic: bring an electrical drawing to life

  live-schematic trace <picture> <parts.json> [-o drawing.json]
      Follows the wires on a picture. parts.json is a list of parts:
      [{ "kind": "coil", "label": "K1", "name": "Motor contactor", "box": [x, y, width, height] }]
      kinds: ${Object.keys(KINDS).join(", ")}

  live-schematic check <drawing.json>
      Checks the file, and lists what a person should look at.

  live-schematic ask <drawing.json> "why won't the motor start?" [--press S1,S2] [--break K1,S0] [--wait 5]
      Presses the buttons in order, waits some seconds, then answers.

  live-schematic find <drawing.json> --load M1 --symptom no-start [--answers yes,no,...]
      Says what to check next on the real machine. Run it again with every answer so far.
      symptoms: ${Object.entries(SYMPTOM)
        .map(([k, v]) => `${k} (${`${v.charAt(0).toLowerCase()}${v.slice(1)}`})`)
        .join(", ")}

  --json   prints the answer as JSON

Only for drawings. Never work on live equipment unless you are trained to.
Website: https://alshadnjr.github.io/live-schematic/`;

class Refusal extends Error {}
const stop = (text: string): never => {
  throw new Refusal(text);
};

function json(path: string | undefined): unknown {
  if (!path) return stop("Which file? Run live-schematic --help.");
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    stop(`Can't open ${path}.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return stop(`${path} is not valid JSON.`);
  }
}
function open(path: string | undefined): Circuit {
  const input = json(path);
  const wrong = mistakes(input);
  return wrong.length ? stop(wrong.join("\n")) : (input as Circuit);
}
const words = (text: string | undefined) =>
  (text ?? "")
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);
const byLabel = (circuit: Circuit, label: string, fits: (p: Part) => boolean = () => true): Part =>
  circuit.parts.find((p) => p.label.toLowerCase() === label.toLowerCase() && fits(p)) ??
  stop(`No part called ${label}. Parts: ${[...new Set(circuit.parts.filter(fits).map((p) => p.label))].join(", ")}.`);

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string", short: "o" },
      press: { type: "string" },
      break: { type: "string" },
      wait: { type: "string" },
      load: { type: "string" },
      symptom: { type: "string" },
      answers: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, file, extra] = positionals;
  const say = (data: unknown, text: string) => console.log(values.json ? JSON.stringify(data, null, 2) : text);
  if (values.help || !command) return console.log(HELP);

  if (command === "trace") {
    const input = json(extra) as { name?: string; parts?: unknown } | unknown[];
    const [{ default: sharp }, { trace }] = await Promise.all([import("sharp"), import("./trace.ts")]);
    const { data, info } = await sharp(file)
      .rotate()
      .flatten({ background: "white" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
      .catch(() => stop(`Can't read ${file} as a picture. Save one page as PNG or JPEG first.`));
    const parts = (() => {
      try {
        return fill(Array.isArray(input) ? input : input.parts, info.width, info.height);
      } catch (e) {
        return stop((e as Error).message);
      }
    })();
    const name = (!Array.isArray(input) && typeof input.name === "string" && input.name.slice(0, 80)) || "Drawing";
    const circuit: Circuit = { name, width: info.width, height: info.height, ...trace({ width: info.width, height: info.height, data }, parts) };
    const target = values.output ?? "drawing.json";
    writeFileSync(target, `${JSON.stringify(circuit)}\n`);
    const open = doubts(circuit);
    return say(
      { file: target, parts: circuit.parts.length, wires: circuit.wires.length, doubts: open },
      [`${circuit.parts.length} parts and ${circuit.wires.length} wires. Saved as ${target}.`, ...open.map((d) => `Look at this: ${d.text}`)].join("\n"),
    );
  }

  const circuit = open(file);
  if (command === "check") {
    const open = doubts(circuit);
    return say({ doubts: open }, open.length ? open.map((d) => `Look at this: ${d.text}`).join("\n") : "Nothing looks wrong. A person should still compare it with the drawing.");
  }
  if (command === "ask") {
    const part = asked(extra ?? stop("Ask a question, in quotes."), circuit) ?? stop(`Which part do you mean? Parts: ${[...new Set(circuit.parts.map((p) => p.label))].join(", ")}.`);
    const load = isLoad(part.kind)
      ? part
      : (circuit.parts.find((p) => isLoad(p.kind) && p.label === part.label) ??
        stop(`${capital(called(part))} is not something that switches on. Ask about ${list(circuit.parts.filter((p) => isLoad(p.kind)).map((p) => p.label))}.`));
    const sim = new Sim(circuit);
    for (const label of words(values.break)) sim.faults.set(byLabel(circuit, label).id, "open");
    sim.solve();
    sim.run(1);
    for (const label of words(values.press)) {
      const hand = byLabel(circuit, label, (p) => p.kind.startsWith("button") || p.kind.startsWith("switch"));
      sim.held.add(hand.label);
      sim.solve();
      sim.run(0.4);
      if (hand.kind.startsWith("button")) sim.held.delete(hand.label);
      sim.solve();
      sim.run(0.4);
    }
    const wait = Number(values.wait ?? 0);
    if (!(wait >= 0 && wait <= 3600)) stop("--wait takes a number of seconds, up to 3600.");
    sim.run(wait);
    const { path: _, ...answer } = why(sim, load);
    return say(answer, [answer.headline, answer.why, answer.next].filter(Boolean).join("\n"));
  }
  if (command === "find") {
    const load = byLabel(circuit, values.load ?? stop("Say what doesn't work, for example --load M1."), (p) => isLoad(p.kind));
    const symptom = (values.symptom ?? "no-start") as Symptom;
    if (!Object.hasOwn(SYMPTOM, symptom)) stop(`The symptom must be one of ${Object.keys(SYMPTOM).join(", ")}.`);
    const finder = new Finder(circuit, load, symptom);
    for (const answer of words(values.answers)) {
      if (answer !== "yes" && answer !== "no") stop("Answers must be yes or no.");
      const check = finder.next();
      if (!check) break;
      finder.answer(check, answer === "yes");
    }
    const check = finder.suspects.length > 1 ? finder.next() : null;
    const left = finder.suspects.map(({ suspect }) => finder.name(suspect));
    if (!left.length) return say({ suspects: [] }, "No single fault on this drawing explains those answers. Check the reading, or look for two faults.");
    if (check) return say({ setup: finder.setup, question: finder.question(check), suspects: left }, `${finder.setup}\n${finder.question(check)}\n${left.length} possible causes left.`);
    return say({ suspects: left }, `Check ${left.join(", or ")}.`);
  }
  stop(`There is no command "${command}". Run live-schematic --help.`);
}

main().catch((e: Error & { code?: string }) => {
  console.error(e instanceof Refusal || e.code?.startsWith("ERR_PARSE_ARGS") ? e.message : (e.stack ?? e));
  process.exitCode = 1;
});
