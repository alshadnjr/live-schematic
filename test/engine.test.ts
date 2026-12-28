import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type Circuit, connect, doubts, type Kind, mistakes, type Part, type Point, type Wire } from "../src/circuit.ts";
import { Finder, faults, howTo, symptomOf } from "../src/find.ts";
import { Sim } from "../src/sim.ts";
import { asked, why } from "../src/why.ts";

const example = (id: string): Circuit => JSON.parse(readFileSync(new URL(`../examples/${id}.json`, import.meta.url), "utf8"));
const get = (c: Circuit, label: string, kind?: Kind) => c.parts.find((p) => p.label === label && (!kind || p.kind === kind)) as Part;
const press = (sim: Sim, label: string, seconds = 0.3) => {
  sim.held.add(label);
  sim.solve();
  sim.run(seconds);
  sim.held.delete(label);
  sim.solve();
  sim.run(seconds);
};

/** Parts in a row between 24 V and 0 V. */
function row(...items: [Kind, string, Partial<Part>?][]): Circuit {
  const ends = (i: number): Point[] => [
    [100, i * 100],
    [100, i * 100 + 60],
  ];
  const parts: Part[] = items.map(([kind, label, more], i) => ({ id: `p${i}`, kind, label, name: label, box: [80, i * 100, 40, 60], ends: ends(i), ...more }));
  const wires: Wire[] = items.map((_, i) => ({
    id: `w${i}`,
    path: [
      [100, i * 100 - 40],
      [100, i * 100],
    ],
  }));
  const last = items.length * 100 - 40;
  parts.push(
    { id: "plus", kind: "supply", label: "+", name: "Plus", box: [90, -50, 20, 20], ends: [[100, -40]], volts: 24 },
    { id: "zero", kind: "supply", label: "0V", name: "Zero", box: [90, last + 30, 20, 20], ends: [[100, last + 40]], volts: 0 },
  );
  wires.push({
    id: "end",
    path: [
      [100, last],
      [100, last + 40],
    ],
  });
  return { name: "Row", width: 200, height: 1000, parts, wires };
}

test("wires that touch are joined, wires that cross are not", () => {
  const wire = (id: string, ...path: Point[]): Wire => ({ id, path });
  const across = connect({ name: "x", width: 9, height: 9, parts: [], wires: [wire("a", [0, 50], [100, 50]), wire("b", [50, 0], [50, 100])] });
  assert.equal(across.edges.length, 2);
  const branch = connect({ name: "x", width: 9, height: 9, parts: [], wires: [wire("a", [0, 50], [100, 50]), wire("b", [50, 0], [50, 50])] });
  assert.equal(branch.edges.length, 3);
  assert.equal(branch.nodes.length, 4);
});

test("a button switches a lamp, and only while it is pressed", () => {
  const sim = new Sim(row(["button-no", "S1"], ["lamp", "H1"]));
  assert.equal(sim.working.size, 0);
  sim.held.add("S1");
  sim.solve();
  assert.equal(sim.working.size, 1);
  sim.held.clear();
  sim.solve();
  assert.equal(sim.working.size, 0);
});

test("the voltage is what a meter would show", () => {
  const sim = new Sim(row(["switch-nc", "S1"], ["lamp", "H1"]));
  const [top, bottom] = sim.net.ends.get("p1") as [number, number];
  assert.ok(Math.abs(sim.between(top, bottom) - 24) < 0.1);
  sim.faults.set("p0", "open");
  sim.solve();
  assert.ok(sim.between(top, bottom) < 0.01);
});

test("two lamps in a row share the voltage and stay dark", () => {
  assert.equal(new Sim(row(["lamp", "H1"], ["lamp", "H2"])).working.size, 0);
});

test("a short circuit blows the fuse, and a new fuse brings it back", () => {
  const sim = new Sim(row(["fuse", "F1"], ["button-no", "S1"]));
  assert.equal(sim.trouble, null);
  sim.held.add("S1");
  sim.solve();
  assert.deepEqual(sim.trouble, { kind: "short", label: "F1" });
  assert.ok(sim.blown.has("p0"));
  sim.reset();
  assert.equal(sim.trouble, null);
  assert.equal(sim.blown.size, 0);
});

test("a relay that cuts its own power chatters", () => {
  const sim = new Sim(row(["contact-nc", "K1"], ["coil", "K1"]));
  sim.run(2);
  assert.equal(sim.trouble?.kind, "chatter");
});

test("motor starter: start, hold, stop", () => {
  const c = example("motor-starter");
  const motor = get(c, "M1").id;
  const sim = new Sim(c);
  sim.run(1);
  assert.ok(!sim.working.has(motor));
  press(sim, "S1");
  assert.ok(sim.working.has(motor), "holds after letting go");
  assert.equal(sim.turning.get(motor), 1);
  press(sim, "S0");
  assert.ok(!sim.working.has(motor));
});

test("motor starter: one dead line stops a three-phase motor", () => {
  const c = example("motor-starter");
  const sim = new Sim(c);
  const third = c.parts.filter((p) => p.label === "F1").at(-1) as Part;
  sim.faults.set(third.id, "open");
  sim.solve();
  press(sim, "S1");
  assert.ok(sim.on.has("K1"), "the contactor pulls in");
  assert.equal(sim.working.has(get(c, "M1").id), false);
});

test("gate: the motor turns both ways, and never gets both contactors", () => {
  const c = example("gate");
  const motor = get(c, "M1").id;
  const sim = new Sim(c);
  press(sim, "S1");
  assert.equal(sim.turning.get(motor), 1);
  press(sim, "S2");
  assert.equal(sim.turning.get(motor), 1, "the lock keeps it opening");
  press(sim, "S0");
  press(sim, "S2");
  assert.equal(sim.turning.get(motor), -1);
  assert.equal(sim.trouble, null);
  sim.held.add("B2");
  sim.solve();
  sim.run(0.3);
  assert.ok(!sim.working.has(motor), "the end switch stops it");
});

test("gate: without the lock, both contactors together are a short circuit", () => {
  const c = example("gate");
  const sim = new Sim(c);
  for (const p of c.parts) if (p.kind === "contact-nc") sim.faults.set(p.id, "stuck");
  sim.held.add("S1").add("S2");
  sim.solve();
  sim.run(0.3);
  assert.equal(sim.trouble?.kind, "short");
});

test("conveyor: the horn sounds for three seconds, then the motor starts", () => {
  const c = example("conveyor");
  const [motor, horn] = [get(c, "M1").id, get(c, "H1").id];
  const sim = new Sim(c);
  press(sim, "S1");
  sim.run(1);
  assert.ok(sim.working.has(horn) && !sim.working.has(motor));
  assert.ok((sim.counting(get(c, "T1", "timer")) ?? 0) > 1);
  sim.run(3);
  assert.ok(!sim.working.has(horn) && sim.working.has(motor));
});

test("why: follows the cause back to the button", () => {
  const c = example("motor-starter");
  const sim = new Sim(c);
  sim.run(1);
  const off = why(sim, get(c, "M1"));
  assert.equal(off.verdict, "off");
  assert.match(off.why, /K1 has not pulled in, because the start button S1 is open/);
  assert.equal(off.next, "Press the start button S1.");
  press(sim, "S1");
  const on = why(sim, get(c, "M1"));
  assert.equal(on.verdict, "on");
  assert.equal(on.next, "To stop it, press the stop button S0.");
  sim.held.add("S0");
  sim.solve();
  sim.run(0.3);
  assert.match(why(sim, get(c, "M1")).next, /[Rr]elease the stop button S0/);
});

test("why: says when something is broken", () => {
  const c = example("motor-starter");
  const sim = new Sim(c);
  sim.faults.set(get(c, "K1", "coil").id, "open");
  sim.held.add("S1");
  sim.solve();
  sim.run(0.3);
  assert.equal(why(sim, get(c, "K1", "coil")).verdict, "broken");
  assert.match(why(sim, get(c, "M1")).why, /should pull in, but it doesn't/);
});

test("why: names the part that a question is about", () => {
  const c = example("conveyor");
  assert.equal(asked("Why won't the motor start?", c)?.label, "M1");
  assert.equal(asked("why is the HORN quiet", c)?.label, "H1");
  assert.equal(asked("what about k2?", c)?.kind, "coil");
  assert.equal(asked("hello", c), null);
});

for (const id of ["motor-starter", "gate", "conveyor"])
  test(`${id}: every single fault that stops the motor is found`, () => {
    const c = example(id);
    const motor = get(c, "M1");
    assert.ok(howTo(c, motor)?.length);
    let hidden = 0;
    for (const fault of faults(c)) {
      const symptom = symptomOf(c, motor, fault);
      if (!symptom) continue;
      const finder = new Finder(c, motor, symptom);
      for (let check = finder.next(); check; check = finder.next()) finder.answer(check, finder.measure(check, fault));
      assert.ok(
        finder.suspects.some((s) => s.suspect.id === fault.id && s.suspect.fault === fault.fault),
        `${finder.name(fault)} was ruled out`,
      );
      assert.ok(finder.checks.length <= 8);
      hidden++;
    }
    assert.ok(hidden > 40);
  });

test("the fault finder says so when the answers fit nothing", () => {
  const c = example("motor-starter");
  const finder = new Finder(c, get(c, "M1"), "no-start");
  const check = finder.next();
  assert.ok(check);
  finder.answer(check, true);
  finder.answer(check, false);
  assert.equal(finder.suspects.length, 0);
  assert.equal(finder.next(), null);
});

test("bad files are refused in words", () => {
  assert.equal(mistakes(example("gate")).length, 0);
  assert.match(mistakes(null)[0] as string, /not a Live Schematic file/);
  assert.match(mistakes({ parts: [], wires: [] }).join(), /name/);
  const c = example("gate") as unknown as { parts: Record<string, unknown>[]; wires: unknown[] };
  c.parts[0] = { ...c.parts[0], kind: "constructor" };
  c.parts[1] = { ...c.parts[1], ends: [[0, Number.NaN]] };
  c.wires[0] = { id: "w", path: [[1, 1]] };
  const text = mistakes(c).join("\n");
  assert.match(text, /kind must be one of/);
  assert.match(text, /ends must be/);
  assert.match(text, /Wire 1/);
});

test("doubts point at what a person should look at", () => {
  const c = example("motor-starter");
  assert.deepEqual(doubts(c), []);
  c.parts = c.parts.filter((p) => p.kind !== "coil");
  assert.match(
    doubts(c)
      .map((d) => d.text)
      .join(),
    /no coil has that label/,
  );
  c.wires = [];
  assert.match(
    doubts(c)
      .map((d) => d.text)
      .join(),
    /no wires/,
  );
});

test("a press is never lost, however busy the computer is", () => {
  const sim = new Sim(example("motor-starter"));
  sim.press("S1");
  sim.release("S1");
  assert.ok(sim.on.has("K1"));
});
