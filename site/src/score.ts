import { $, make } from "./dom.ts";
import { EXAMPLES } from "./load.ts";
import score from "./score.json";

const number = (n: number) => n.toLocaleString("en");

/** Shows the recorded test results. The mistakes are drawn as clearly as the rest. */
export function scores() {
  const { drawings, perfect, connections, right } = score.wires;
  const wrong = drawings - perfect;
  $("score-perfect").textContent = number(perfect);
  $("score-all").textContent = number(drawings);
  $("marks-text").textContent = `Each line is one drawing. The ${wrong} crosses are drawings with at least one mistake.`;
  $("score-wires").textContent =
    `That is ${number(right)} of ${number(connections)} connections, or ${((right / connections) * 100).toFixed(1)}%. The circuits are random, and aged like old scans: specks, faded ink, gaps and a tilt.`;

  // Spread the mistakes evenly, because their order in the test means nothing.
  const bad = new Set(Array.from({ length: wrong }, (_, i) => Math.floor(((i + 0.5) * drawings) / wrong)));
  const columns = 50;
  let [lines, crosses] = ["", ""];
  for (let i = 0; i < drawings; i++) {
    const [x, y] = [(i % columns) * 10 + 5, Math.floor(i / columns) * 22 + 3];
    if (bad.has(i)) crosses += `M${x - 3} ${y + 4}l6 8m0-8l-6 8`;
    else lines += `M${x} ${y}v16`;
  }
  const svg = $("marks") as unknown as SVGElement;
  svg.setAttribute("viewBox", `0 0 ${columns * 10} ${Math.ceil(drawings / columns) * 22}`);
  svg.innerHTML = `<path d="${lines}"/><path class="bad" d="${crosses}"/>`;

  const total = score.finder.reduce((a, f) => ({ faults: a.faults + f.faults, found: a.found + f.found, checks: a.checks + f.checks }), { faults: 0, found: 0, checks: 0 });
  $("score-found").textContent = `${total.found} of ${total.faults} hidden faults found, with about ${Math.round(total.checks / total.faults)} checks each.`;
  $("score-rows").replaceChildren(
    ...score.finder.map((f) => {
      const row = make("tr");
      row.append(
        make("th", EXAMPLES.find((e) => e.id === f.id)?.circuit.name ?? f.id, { scope: "row" }),
        make("td", String(f.faults)),
        make("td", String(f.found)),
        make("td", `${(f.checks / f.faults).toFixed(1)}, at most ${f.most}`),
      );
      return row;
    }),
  );
}
