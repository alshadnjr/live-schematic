import { Sim, STEP } from "../../src/sim.ts";
import { Bench, type Drawing, type Mode } from "./bench.ts";
import { $, button, make, onSize, phone, toast } from "./dom.ts";
import { Hero } from "./hero.ts";
import { EXAMPLES, example, openFile, type Pages, Problem, readWithClaude, save } from "./load.ts";
import { type Command, menu } from "./menu.ts";
import { goTo, motion } from "./motion.ts";
import { scores } from "./score.ts";
import { Story } from "./story.ts";

const root = document.documentElement;
scores();
const bench = new Bench();

// Examples and files.
const chips = EXAMPLES.map(({ id, circuit }) => button(circuit.name, () => show(id), { "data-id": id }));
$("examples").append(...chips);
let current = "";
async function show(id: string) {
  current = id;
  bench.open(await example(id));
}
bench.onOpen = () => {
  const { own } = bench.drawing;
  if (own) current = "";
  $("drawing-note").textContent = own ? "Your drawing" : "Example drawing";
  for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.id === current));
};
$("save").addEventListener("click", () => {
  save(bench.drawing);
  bench.unsaved = false;
  toast("Saved. Open this file here to go on.");
});
addEventListener("beforeunload", (e) => {
  if (bench.unsaved) e.preventDefault();
});

const file = $<HTMLInputElement>("file");
const opener = $<HTMLDialogElement>("opener");
const choose = () => file.click();
for (const id of ["choose", "open-drawing", "end-open"]) $(id).addEventListener("click", choose);
file.addEventListener("change", () => {
  const chosen = file.files?.[0];
  file.value = "";
  if (chosen) void open(chosen);
});
const drop = $("drop");
for (const [name, on] of [
  ["dragover", true],
  ["dragleave", false],
  ["drop", false],
] as const)
  addEventListener(name, (event) => {
    event.preventDefault();
    drop.classList.toggle("over", on);
    const dropped = name === "drop" && event.dataTransfer?.files[0];
    if (dropped) void open(dropped);
  });
$("opener-close").addEventListener("click", () => opener.close());
opener.addEventListener("click", (event) => event.target === opener && opener.close());

const complain = (error: unknown) => (error instanceof Problem ? error.message : "Something went wrong while opening this file. Try another one.");
async function open(chosen: File) {
  $("file-problem").textContent = "";
  try {
    const got = await openFile(chosen);
    if ("count" in got) return got.count > 1 ? pages(got) : prepare(await got.page(1));
    if (got.circuit.parts.length) return start(got);
    prepare(got);
  } catch (error) {
    $("file-problem").textContent = complain(error);
    toast(complain(error));
  }
}
function start(drawing: Drawing, mode: Mode = "use") {
  opener.close();
  bench.open(drawing);
  if (mode !== "use") bench.go(mode);
  goTo("desk");
}
function ask(title: string, ...items: HTMLElement[]) {
  $("opener-body").replaceChildren(make("h2", title, { id: "opener-title" }), ...items);
  if (!opener.open) opener.showModal();
}
function pages({ count, page }: Pages) {
  const input = make("input", "", { id: "page-number", type: "number", min: "1", max: String(count), value: "1", required: "" });
  const form = make("form");
  const problem = make("p", "", { role: "alert" });
  const go = make("button", "Open this page", { type: "submit", class: "push" });
  form.append(make("label", `Page, from 1 to ${count}`, { for: "page-number" }), input, go, problem);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    go.disabled = true;
    try {
      prepare(await page(Number(input.value)));
    } catch (error) {
      problem.textContent = complain(error);
    }
    go.disabled = false;
  });
  ask("Which page is the drawing on?", form);
}
/** The picture is here. Now someone has to say where its parts are. */
function prepare(drawing: Drawing) {
  const preview = drawing.picture;
  preview.className = "preview";
  preview.setAttribute("role", "img");
  preview.setAttribute("aria-label", "Your drawing");
  const form = make("form");
  const key = make("input", "", { id: "key", type: "password", autocomplete: "off", spellcheck: "false", required: "" });
  const problem = make("p", "", { role: "alert" });
  const go = make("button", "Read the parts with Claude", { type: "submit", class: "push" });
  form.append(
    make("label", "Claude API key", { for: "key" }),
    key,
    make(
      "p",
      "The picture and the key go straight to Anthropic, and nowhere else. The key is gone when you close this tab. Your account pays for the reading, and Anthropic keeps the picture for up to 30 days.",
      { class: "small" },
    ),
    go,
    problem,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    go.disabled = true;
    go.textContent = "Reading. This can take a few minutes.";
    problem.textContent = "";
    try {
      await readWithClaude(drawing, key.value.trim());
      start(drawing, "fix");
    } catch (error) {
      problem.textContent = complain(error);
    }
    go.disabled = false;
    go.textContent = "Read the parts with Claude";
  });
  const mine = make("div", "", { class: "mine" });
  mine.append(
    make("p", "Or draw a box around each symbol. The wires are found for you."),
    button("Mark the parts myself", () => start(drawing, "fix"), { class: "flat" }),
  );
  ask("Who reads the symbols?", preview, form, mine);
}

for (const copy of document.querySelectorAll<HTMLButtonElement>(".copy"))
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(copy.previousElementSibling?.textContent ?? "");
      toast("Copied.");
    } catch {
      toast("Your browser didn't allow copying. Select the text instead.");
    }
  });

// The opening scene has its own little machine.
let hero: Hero | null = null;
let story: Story | null = null;
let heroSim: Sim | null = null;
const begin = $("hero-start");
const runs = () => Boolean(heroSim?.on.has("K1"));
function press(label: string) {
  if (!heroSim || heroSim.held.has(label)) return;
  const sim = heroSim;
  sim.press(label);
  hero?.read();
  setTimeout(() => {
    sim.release(label);
    hero?.read();
    tellHero();
  }, 280);
}
$("hero-try").addEventListener("click", () => {
  bench.go("use");
  goTo("desk");
});
$("hero-upload").addEventListener("click", () => goTo("yours"));
begin.addEventListener("click", () => press(runs() ? "S0" : "S1"));
function tellHero() {
  begin.textContent = runs() ? "Stop this motor" : "Start this motor";
  $("hero-note").textContent = runs() ? "The motor runs. K1 keeps itself on after you let go." : "Or press S1 on the paper.";
}

const table = $<HTMLCanvasElement>("table");
/** Where the words of the opening scene stand, so that the sheet can lie beside them. */
const words = () =>
  [...document.querySelectorAll<HTMLElement>(".hero-text .line-mask, .hero-text p, .hero-text .push")].map((e): [number, number, number, number] => {
    const { offsetLeft: x, offsetTop: y } = e.offsetParent as HTMLElement;
    return [x + e.offsetLeft, y + e.offsetTop, e.offsetWidth, e.offsetHeight];
  });
async function openHero() {
  const first = await example("motor-starter");
  heroSim = new Sim(first.circuit);
  heroSim.run(0.2);
  try {
    hero = new Hero(table, heroSim, first.picture, phone.matches);
  } catch {
    // No WebGL. The flat drawing below does everything that this scene does.
    root.classList.add("flat-hero");
    $("hero-note").textContent = "Your browser can't show the 3D sheet, but everything below works.";
  }
  story = new Story($<HTMLCanvasElement>("story"), first);
  if (!hero) return;
  const { sim } = hero;
  setInterval(() => {
    if (document.hidden || !sim.step()) return;
    hero?.read();
    tellHero();
  }, STEP * 1000);
  let width = 0;
  onSize(table, () => {
    // Phones change the height while scrolling. Only a new width is worth drawing everything again.
    if (table.clientWidth === width && phone.matches) return;
    width = table.clientWidth;
    if (hero) hero.words = words();
    hero?.resize(table.clientWidth, table.clientHeight);
  });
  new IntersectionObserver(([e]) => hero?.show(Boolean(e?.isIntersecting))).observe(table);
  const at = (event: PointerEvent): [number, number] => {
    const box = table.getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2];
  };
  const section = $("hero");
  section.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "mouse" || !hero) return;
      const [x, y] = at(event);
      hero.pointer = { x, y };
      hero.go();
      section.style.cursor = hero.pick(x, y) ? "pointer" : "";
    },
    { passive: true },
  );
  section.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("a, button")) return;
    const label = hero?.pick(...at(event as PointerEvent));
    if (label) press(label);
  });
}

// White paper or blueprint.
const isBlue = () => root.dataset.print === "blue";
function print(name: string) {
  root.dataset.print = name;
  $("print-name").textContent = name === "blue" ? "White paper" : "Blueprint";
  $("print").setAttribute("aria-label", `Switch to ${name === "blue" ? "white paper" : "blueprint"}`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", name === "blue" ? "#16296b" : "#e9e7f3");
  bench.retint();
  hero?.retint();
  story?.retint();
}
const turn = () => {
  const name = isBlue() ? "white" : "blue";
  print(name);
  try {
    localStorage.setItem("print", name);
  } catch {
    // Storage is switched off. The choice lasts until the page is closed.
  }
};
print(root.dataset.print ?? "white");
$("print").addEventListener("click", turn);

const at = (mode: Mode) => () => {
  goTo("desk");
  bench.go(mode);
};
menu((): Command[] => [
  [
    "Why won't the motor start?",
    () => {
      at("use")();
      bench.ask("Why won't the motor start?");
    },
  ],
  ["Use it: press the buttons", at("use")],
  ["Break something", at("break")],
  ["Find a hidden fault", at("find")],
  ["Edit the reading", at("fix")],
  ["Open your own drawing", choose],
  ...EXAMPLES.map(({ id, circuit }): Command => [`Example: ${circuit.name}`, () => void show(id).then(() => goTo("desk"))]),
  ["How it reads a drawing", () => goTo("how")],
  ["See the score", () => goTo("score")],
  [isBlue() ? "Switch to white paper" : "Switch to blueprint", turn],
  ["Open the code on GitHub", () => location.assign("https://github.com/alshadnjr/live-schematic")],
]);

const sections = ["bench", "how", "score", "yours"].map((id) => $(id));
const links = [...document.querySelectorAll<HTMLAnchorElement>(".bar nav a[href^='#']")];
const spy = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) links.find((a) => a.hash === `#${target.id}`)?.classList.toggle("here", isIntersecting);
  },
  { rootMargin: "-50% 0px -50% 0px" },
);
for (const section of sections) spy.observe(section);

try {
  await show("motor-starter");
  await openHero();
} catch (error) {
  // The words still have to appear when the example can't be loaded.
  root.classList.add("flat-hero");
  reportError(error);
}
await motion(
  (value) => {
    if (!hero) return;
    hero.scroll = value;
    hero.go();
  },
  (value) => story?.move(value),
);
