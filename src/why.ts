import { type Circuit, isHand, isLoad, type Part } from "./circuit.ts";
import type { Sim } from "./sim.ts";

export type Answer = {
  verdict: "on" | "off" | "broken";
  headline: string;
  why: string;
  next: string;
  /** Edges of the net that the power takes, or would take. */
  path: number[];
};

const small = (name: string) => (/^[A-Z][a-z]/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);
export const called = (part: Part) => `the ${small(part.name)} ${part.label}`;
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const list = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const verb = (part: Part) => (part.kind === "motor" ? "run" : part.kind === "coil" || part.kind === "timer" ? "pull in" : "come on");
const state = (part: Part) => (part.kind === "motor" ? "running" : part.kind === "coil" || part.kind === "timer" ? "pulled in" : "on");

type Route = { edges: number[]; open: Map<string, number> };

/** The cheapest way from a node to every supply, where an open contact costs something and a closed one is free. */
function routes(sim: Sim, from: number, ownLabel: string): Map<Part, Route> {
  const { edges, ends } = sim.net;
  const price = (part: Part) => (sim.expected(part) ? 0.01 : part.label === ownLabel ? 20 : isHand(part.kind) ? 1 : part.kind === "contact-no" ? 1.3 : 1.6);
  const supplies = new Map(sim.circuit.parts.filter((p) => p.kind === "supply").map((p) => [(ends.get(p.id) as number[])[0], p]));
  const best = new Map<number, { cost: number; edge: number; back: number }>([[from, { cost: 0, edge: -1, back: -1 }]]);
  const todo = new Set([from]);
  const out = new Map<Part, Route>();
  while (todo.size) {
    const at = [...todo].reduce((a, b) => ((best.get(b)?.cost ?? 0) < (best.get(a)?.cost ?? 0) ? b : a));
    todo.delete(at);
    const supply = supplies.get(at);
    if (supply) {
      const route: Route = { edges: [], open: new Map() };
      for (let n = at, s = best.get(n); s && s.edge >= 0; n = s.back, s = best.get(n)) {
        route.edges.push(s.edge);
        const part = edges[s.edge]?.part;
        if (part && !sim.expected(part)) route.open.set(part.id, price(part));
      }
      out.set(supply, route);
      continue;
    }
    edges.forEach((e, i) => {
      if ((e.a !== at && e.b !== at) || (e.part && isLoad(e.part.kind))) return;
      const to = e.a === at ? e.b : e.a;
      const cost = (best.get(at)?.cost ?? 0) + (e.part ? price(e.part) : 0.001);
      if (cost < (best.get(to)?.cost ?? Number.POSITIVE_INFINITY)) {
        best.set(to, { cost, edge: i, back: at });
        todo.add(to);
      }
    });
  }
  return out;
}

/** The way power should reach every end of a load. Each end needs a different supply. */
function wayTo(sim: Sim, load: Part): Route | null {
  const choices = (sim.net.ends.get(load.id) as number[]).map((n) => [...routes(sim, n, load.label)]);
  const labelOf = new Map(sim.circuit.parts.map((p) => [p.id, p.label]));
  let best: (Route & { cost: number }) | null = null;
  const pick = (i: number, used: Part[], edges: number[], open: Map<string, number>) => {
    const choice = choices[i];
    if (!choice) {
      // One contactor that closes three contacts is one thing to do, not three.
      const devices = new Map([...open].map(([id, cost]) => [labelOf.get(id), cost]));
      const cost = [...devices.values()].reduce((a, b) => a + b, 0) + edges.length / 1000;
      if (!best || cost < best.cost) best = { edges, open, cost };
      return;
    }
    for (const [supply, route] of choice) {
      if (used.some((u) => (u.volts ?? 0) === (supply.volts ?? 0) && (!u.volts || (u.phase ?? 0) === (supply.phase ?? 0)))) continue;
      pick(i + 1, [...used, supply], [...edges, ...route.edges], new Map([...open, ...route.open]));
    }
  };
  pick(0, [], [], new Map());
  return best;
}

/** The same drawing with nothing broken, with hands and relays exactly where they are now. */
function healthy(sim: Sim): Sim {
  const twin = sim.copy();
  twin.faults.clear();
  twin.blown.clear();
  twin.solve();
  return twin;
}

export function why(sim: Sim, load: Part, seen: string[] = []): Answer {
  const { parts } = sim.circuit;
  const it = called(load);
  const on = sim.working.has(load.id);
  const should = healthy(sim).working.has(load.id);
  const way = wayTo(sim, load);
  const path = way?.edges ?? [];
  if (on !== should)
    return {
      verdict: "broken",
      headline: on ? `${capital(it)} is ${state(load)}, and it should not be.` : `${capital(it)} should ${verb(load)}, but it doesn't.`,
      why: on ? "On the drawing, nothing gives it power now. Something passes power that should not." : "On the drawing, the way to it is open now. Something on that way is broken.",
      next: "Find the fault.",
      path,
    };
  if (on) {
    const through = [
      ...new Set(
        path
          .map((e) => sim.net.edges[e]?.part)
          .filter((p) => p && p.kind !== "link")
          .map((p) => (p as Part).label),
      ),
    ].reverse();
    const stop = [...parts].sort((a, b) => Number(b.kind.startsWith("button")) - Number(a.kind.startsWith("button"))).find((p) => isHand(p.kind) && stops(sim, p, load));
    return {
      verdict: "on",
      headline: `${capital(it)} is ${state(load)}.`,
      why: through.length ? `Power reaches it through ${list(through)}.` : "It is wired straight to the supply.",
      next: stop ? `To stop it, ${sim.held.has(stop.label) ? "release" : stop.kind.startsWith("button") ? "press" : "switch"} ${called(stop)}.` : "",
      path,
    };
  }
  if (!way) return { verdict: "off", headline: `Power has no way to reach ${it}.`, why: "No wires on this drawing join it to two different supplies.", next: "Check the wires of the reading.", path };

  // Follow the cause back: the motor waits for a contactor, the contactor waits for a button.
  const open = [...way.open.keys()].map((id) => parts.find((p) => p.id === id) as Part).filter((p, i, all) => all.findIndex((q) => q.label === p.label) === i);
  const waits = open.map((p) => {
    if (isHand(p.kind)) return { text: `${called(p)} is open`, todo: sim.held.has(p.label) ? `release ${called(p)}` : `${p.kind.startsWith("button") ? "press" : "switch"} ${called(p)}` };
    const coil = parts.find((c) => (c.kind === "coil" || c.kind === "timer") && c.label === p.label);
    if (p.kind === "contact-nc")
      return {
        text: `${p.label} is pulled in and blocks it`,
        todo: coil
          ? small(
              why(sim, coil, [...seen, load.label])
                .next.replace("To stop it, ", "")
                .replace(/\.$/, ""),
            )
          : "",
      };
    if (!coil) return { text: `the contact ${p.label} is open`, todo: "" };
    const left = sim.counting(coil);
    if (left !== null) {
      const seconds = Math.max(1, Math.ceil((coil.seconds ?? 3) - left));
      return { text: `${called(coil)} is still counting`, todo: `wait ${seconds} ${seconds === 1 ? "second" : "seconds"}` };
    }
    if (seen.includes(coil.label)) return { text: `${called(coil)} has not pulled in`, todo: "" };
    const deeper = why(sim, coil, [...seen, load.label]);
    if (deeper.verdict === "broken") return { text: `${called(coil)} should pull in, but it doesn't`, todo: "find the fault" };
    return {
      text: `${called(coil)} has not pulled in${deeper.why ? `, because ${small(deeper.why.replace(/^It is off because /, "").replace(/\.$/, ""))}` : ""}`,
      todo: small(deeper.next.replace(/\.$/, "")),
    };
  });
  const todo = [...new Set(waits.map((w) => w.todo).filter(Boolean))];
  return {
    verdict: "off",
    headline: `${capital(it)} is off.`,
    why: waits.length ? `It is off because ${list(waits.map((w) => w.text))}.` : "It does not get enough voltage.",
    next: todo.length ? `${capital(list(todo))}.` : "",
    path,
  };
}

function stops(sim: Sim, hand: Part, load: Part): boolean {
  const twin = sim.copy();
  if (twin.held.has(hand.label)) twin.held.delete(hand.label);
  else twin.held.add(hand.label);
  twin.solve();
  twin.run(0.3);
  return !twin.working.has(load.id);
}

/** Matches a question to a part: "why won't the motor start?" */
export function asked(question: string, circuit: Circuit): Part | null {
  const words = ` ${question.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, " ")} `;
  const order = [...circuit.parts].sort((a, b) => Number(isLoad(b.kind)) - Number(isLoad(a.kind)));
  return (
    order.find((p) => words.includes(` ${p.label.toLowerCase()} `)) ??
    order.find((p) => words.includes(` ${p.name.toLowerCase()} `)) ??
    order.find(
      (p) =>
        isLoad(p.kind) &&
        p.name
          .toLowerCase()
          .split(" ")
          .some((w) => w.length > 3 && words.includes(` ${w} `)),
    ) ??
    order.find((p) =>
      p.name
        .toLowerCase()
        .split(" ")
        .some((w) => w.length > 3 && !["button", "contact", "supply"].includes(w) && words.includes(` ${w} `)),
    ) ??
    null
  );
}
