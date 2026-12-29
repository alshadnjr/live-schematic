import { along, type Circuit, doubts, isHand, isLoad, KINDS, type Kind, type Part, type Point } from "../../src/circuit.ts";
import { type Check, Finder, faults, howTo, nameOf, placeOf, type Suspect, SYMPTOM, type Symptom, sidesOf, symptomOf } from "../../src/find.ts";
import { guess } from "../../src/read.ts";
import type { Gray } from "../../src/sheet.ts";
import { Sim, STEP } from "../../src/sim.ts";
import { trace } from "../../src/trace.ts";
import { type Answer, asked, called, capital, why } from "../../src/why.ts";
import { $, button, calm, make, onSize, phone, tint, toast } from "./dom.ts";
import { inkOf, type Look, middle, Painter } from "./paint.ts";

export type Mode = "use" | "break" | "find" | "fix";
export type Drawing = { circuit: Circuit; gray: Gray; picture: HTMLCanvasElement; own: boolean };
type Hunt = { finder: Finder; hidden: Suspect | null; check: Check | null; last: string; solved: boolean };

const PRESSED = 260;
const clone = (c: Circuit): Circuit => structuredClone(c);

/** The workbench: the drawing, everything you can do to it, and the panel beside it. */
export class Bench {
  drawing!: Drawing;
  sim!: Sim;
  mode: Mode = "use";
  onOpen: () => void = () => {};
  private painter = new Painter();
  private look: Look = {};
  private load!: Part;
  private hunt: Hunt | null = null;
  private zoom = 1;
  private dirty = true;
  private seen = false;
  private said = "";
  private undo: Circuit[] = [];
  /** Marked by hand and not saved yet, so leaving the page would lose it. */
  unsaved = false;
  private tool: "pick" | "box" | "join" = "pick";
  /** Once someone draws a wire by hand, following the wires again would lose it. */
  private byHand = false;
  private board = $<HTMLCanvasElement>("live");
  private started = new Map<string, number>();
  /** What a finger is holding down on the drawing. */
  private finger: { id: number; part?: Part; from: Point } | null = null;

  constructor() {
    for (const tab of document.querySelectorAll<HTMLButtonElement>("#modes button")) tab.addEventListener("click", () => this.go(tab.dataset.mode as Mode));
    $("ask").addEventListener("submit", (event) => {
      event.preventDefault();
      this.ask($<HTMLInputElement>("question").value);
    });
    $("zoom-in").addEventListener("click", () => this.scale(1.5));
    $("zoom-out").addEventListener("click", () => this.scale(1 / 1.5));
    $("question").addEventListener("input", () => {
      $("ask-problem").textContent = "";
    });
    $("break-part").addEventListener("change", () => this.offer());
    $("break-it").addEventListener("click", () => {
      const [id, kind] = $<HTMLSelectElement>("break-list").value.split("|") as [string, Suspect["fault"]];
      this.hurt(id, kind);
    });
    $("repair-all").addEventListener("click", () => this.repair());
    this.board.addEventListener("pointerdown", (e) => this.down(e));
    this.board.addEventListener("pointermove", (e) => this.move(e));
    for (const name of ["pointerup", "pointercancel"] as const) this.board.addEventListener(name, (e) => this.up(e, name === "pointerup"));
    this.board.addEventListener("pointerleave", () => this.name(null));
    new IntersectionObserver(([e]) => {
      this.seen = Boolean(e?.isIntersecting);
      if (this.seen) this.frame(performance.now());
    }).observe($("paper"));
    onSize($("scroller"), () => this.fit());
    setInterval(() => this.tick(), STEP * 1000);
  }

  open(drawing: Drawing) {
    this.drawing = drawing;
    this.undo = [];
    this.unsaved = false;
    this.byHand = false;
    this.zoom = 1;
    this.painter = new Painter();
    $("scroller").scrollTo(0, 0);
    this.rebuild();
    this.retint();
    this.fit();
    this.go("use");
    // A phone shows only a piece of the sheet, so start at the first button.
    const first = drawing.circuit.parts.find((p) => isHand(p.kind) && p.kind.endsWith("no"));
    if (first) this.show(middle(first), true);
    this.onOpen();
  }

  /** The circuit changed, so everything that hangs on it starts again. */
  private rebuild() {
    const { circuit } = this.drawing;
    this.sim = new Sim(circuit);
    this.sim.run(1);
    const loads = this.loads();
    this.load = loads.find((p) => p.label === this.load?.label) ?? loads.find((p) => p.kind === "motor") ?? (loads[0] as Part);
    $("drawing-name").textContent = circuit.name;
    this.board.setAttribute("aria-label", `The drawing ${circuit.name}: ${circuit.parts.length} parts and ${circuit.wires.length} wires. The buttons below it do the same as pressing on it.`);
    this.controls();
    $("loads").replaceChildren(
      ...loads.map((p) =>
        button(
          p.label,
          () => {
            this.load = p;
            this.said = "";
            this.tell();
          },
          { title: p.name, "data-id": p.id },
        ),
      ),
    );
    this.breakable = this.groups();
    $("break-part").replaceChildren(...[...this.breakable.keys()].map((name) => make("option", name, { value: name })));
    this.offer();
    this.said = "";
    this.tell();
  }
  private loads = () => this.drawing.circuit.parts.filter((p, i, all) => isLoad(p.kind) && all.findIndex((q) => isLoad(q.kind) && q.label === p.label) === i);

  /** What can break, sorted under the part where someone would look for it. A wire is listed at both of its ends. */
  private breakable = new Map<string, [string, string][]>();
  private groups() {
    const { circuit } = this.drawing;
    const all = faults(circuit);
    const title = (p: Part) => (p.name === p.label ? p.label : `${p.label}, ${p.name}`);
    const found = new Map<string, [string, string][]>();
    for (const name of new Set(circuit.parts.map(title))) {
      const list: [string, string][] = [];
      for (const f of all) {
        const sides = f.wire ? sidesOf(circuit, f.wire) : [];
        const other = sides.findIndex((p) => p && title(p) === name) === 0 ? sides[1] : sides[0];
        if (f.part && title(f.part) === name) list.push([`${f.id}|${f.fault}`, f.fault === "stuck" ? "It is stuck closed" : f.part.kind === "supply" ? "It gives no voltage" : "It has no connection"]);
        else if (sides.some((p) => p && title(p) === name)) list.push([`${f.id}|${f.fault}`, `The wire to ${other ? called(other) : "a loose end"}`]);
      }
      // Three poles share one name, so they are numbered.
      const twins = (text: string, until = list.length) => list.slice(0, until).filter(([, other]) => other === text).length;
      found.set(
        name,
        list.map(([value, text], i) => [value, twins(text) > 1 ? `${text}, ${twins(text, i + 1)} of ${twins(text)}` : text]),
      );
    }
    return found;
  }
  private offer() {
    const list = this.breakable.get($<HTMLSelectElement>("break-part").value) ?? [];
    $("break-list").replaceChildren(...list.map(([value, text]) => make("option", text, { value })));
  }

  /** The real buttons and switches of the machine, as things to press. */
  private controls() {
    const hands = this.drawing.circuit.parts.filter((p, i, all) => isHand(p.kind) && all.findIndex((q) => isHand(q.kind) && q.label === p.label) === i);
    $("hands").replaceChildren(
      ...hands.map((part) => {
        const springs = part.kind.startsWith("button");
        const key = make("button", "", { type: "button", class: `hand ${springs ? "press" : "flip"}`, "data-label": part.label });
        if (!springs) key.setAttribute("aria-pressed", "false");
        key.append(make("i", "", { "aria-hidden": "true" }), make("b", part.label), make("span", part.name));
        if (springs) {
          let used = 0;
          key.addEventListener("pointerdown", (e) => {
            if (e.button) return;
            used = performance.now();
            key.setPointerCapture(e.pointerId);
            this.hold(part.label, true);
          });
          for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) key.addEventListener(end, () => this.hold(part.label, false));
          key.addEventListener("keydown", (e) => {
            if (e.key !== " " && e.key !== "Enter") return;
            used = performance.now();
            if (!e.repeat) this.hold(part.label, true);
          });
          key.addEventListener("keyup", () => this.hold(part.label, false));
          key.addEventListener("blur", () => this.hold(part.label, false));
          // Screen readers only send a click.
          key.addEventListener("click", () => {
            if (performance.now() - used < 5000 || this.sim.held.has(part.label)) return;
            this.pulse(part.label);
          });
        } else key.addEventListener("click", () => this.hold(part.label, !this.sim.held.has(part.label)));
        return key;
      }),
    );
    $("hands").hidden = !hands.length;
  }

  /** Presses a button, or lets it go. A quick tap still lasts long enough for a relay to pull in. */
  private hold(label: string, on: boolean) {
    if (this.sim.held.has(label) === on) return;
    if (on) this.started.set(label, performance.now());
    else {
      const left = PRESSED - (performance.now() - (this.started.get(label) ?? 0));
      if (left > 0) {
        setTimeout(() => this.hold(label, false), left);
        return;
      }
    }
    if (on) this.sim.press(label);
    else this.sim.release(label);
    $("answer").classList.remove("kept");
    this.changed();
  }
  pulse(label: string) {
    this.hold(label, true);
    setTimeout(() => this.hold(label, false), PRESSED + 60);
  }

  private tick() {
    if (!this.drawing || document.hidden || this.mode === "find" || this.mode === "fix") return;
    const counting = this.drawing.circuit.parts.some((p) => this.sim.counting(p) !== null);
    if (this.sim.step()) this.changed();
    else if (counting) this.changed();
  }
  private changed() {
    this.dirty = true;
    this.tell();
    for (const key of $("hands").children as HTMLCollectionOf<HTMLElement>) {
      const on = this.sim.held.has(key.dataset.label as string);
      key.classList.toggle("down", on);
      if (key.hasAttribute("aria-pressed")) key.setAttribute("aria-pressed", String(on));
    }
    this.frame(performance.now());
  }

  go(mode: Mode) {
    if (!this.loads().length && mode !== "fix") {
      mode = "fix";
      toast("First mark the parts of this drawing.");
    }
    if (this.mode === "fix" && mode !== "fix") this.rebuild();
    this.mode = mode;
    this.hunt = null;
    this.tool = "pick";
    this.look = {};
    for (const tab of document.querySelectorAll<HTMLButtonElement>("#modes button")) tab.setAttribute("aria-pressed", String(tab.dataset.mode === mode));
    for (const name of ["use", "break", "find", "fix"]) $(`panel-${name}`).hidden = name !== mode;
    $("panel-answer").hidden = mode === "find" || mode === "fix";
    $("hands").hidden = mode === "find" || mode === "fix" || !$("hands").childElementCount;
    if (mode === "find") {
      this.repair();
      this.hide();
    }
    if (mode === "fix") {
      this.repair();
      this.fixPanel();
    }
    this.said = "";
    this.tell();
    this.paint();
  }

  /* Answers */

  ask(question: string) {
    const input = $<HTMLInputElement>("question");
    $("ask-problem").textContent = question.trim() ? "" : "Type a question first, such as: Why won't the motor start?";
    if (!question.trim()) return input.focus();
    const part = asked(question, this.drawing.circuit);
    const load = part && (isLoad(part.kind) ? part : this.loads().find((p) => p.label === part.label));
    if (this.mode === "find" || this.mode === "fix") this.go("use");
    if (load) {
      this.load = load;
      this.said = "";
      return this.tell(true);
    }
    const names = this.loads()
      .map((p) => p.label)
      .join(", ");
    this.say(
      part
        ? { headline: `${capital(called(part))} ${this.sim.closed(part) ? "lets power through" : "is open"}.`, why: `Ask about something that switches on: ${names}.`, next: "" }
        : { headline: "Which part do you mean?", why: `Use its label or its name. This drawing has ${names}.`, next: "" },
      "off",
    );
    this.look.path = [];
    $("answer").classList.add("kept");
    this.tell();
  }

  /** Keeps the answer true while the machine runs. */
  private tell(loud = false) {
    if (this.mode === "find" || this.mode === "fix" || !this.load) return;
    // A sentence about a question stays until someone does something.
    const kept = $("answer").classList.contains("kept") && !loud && Boolean(this.said);
    for (const chip of $("loads").children as HTMLCollectionOf<HTMLElement>) {
      chip.setAttribute("aria-pressed", String(!kept && chip.dataset.id === this.load.id));
      chip.toggleAttribute("data-on", this.sim.working.has(chip.dataset.id as string));
    }
    if (kept) return;
    $("answer").classList.remove("kept");
    const { trouble } = this.sim;
    if (trouble?.kind === "short") {
      this.look.path = [];
      return this.say(
        {
          headline: "Short circuit.",
          why: trouble.label
            ? `Power found a way back without going through a load. ${trouble.label} blew, to stop a fire.`
            : "Power found a way back without going through a load, and no fuse stops it.",
          next: "Repair it, then start again.",
        },
        "broken",
        ["Start again", () => this.again()],
      );
    }
    if (trouble?.kind === "chatter") {
      return this.say({ headline: `${trouble.label} rattles.`, why: "It switches off its own power, drops out, and starts again. A real relay burns out that way.", next: "" }, "broken", [
        "Start again",
        () => this.again(),
      ]);
    }
    const answer = why(this.sim, this.load);
    this.look.path = answer.path;
    this.say(answer, answer.verdict);
  }
  private again() {
    this.sim.faults.clear();
    this.sim.reset();
    this.sim.run(0.5);
    this.hurts();
    this.changed();
  }
  private say({ headline, why, next }: Omit<Answer, "path" | "verdict">, verdict: string, action?: [string, () => void]) {
    const text = [headline, why, next].join("|");
    if (text === this.said) return;
    const fresh = this.said.split("|")[0] !== headline;
    this.said = text;
    const box = $("answer");
    box.dataset.verdict = verdict;
    $("headline").textContent = headline;
    $("why").textContent = why;
    $("next").textContent = next;
    $("next").hidden = !next;
    $("answer-action").replaceChildren(...(action ? [button(...action, { class: "flat" })] : []));
    if (fresh && !calm) {
      box.classList.remove("new");
      void box.offsetWidth;
      box.classList.add("new");
    }
    this.dirty = true;
  }

  /* Breaking things */

  private hurt(id: string, fault: Suspect["fault"] | null) {
    if (fault) this.sim.faults.set(id, fault);
    else this.sim.faults.delete(id);
    this.sim.blown.clear();
    this.sim.trouble = null;
    this.sim.solve();
    this.hurts();
    this.changed();
  }
  private hurts() {
    const list = [...this.sim.faults].map(([id, fault]) => {
      const part = this.drawing.circuit.parts.find((p) => p.id === id);
      const item = make("li", capital(nameOf(this.drawing.circuit, { id, fault, ...(part ? { part } : { wire: id }) })));
      item.append(button("Repair", () => this.hurt(id, null), { class: "flat", "aria-label": `Repair ${item.textContent}` }));
      return item;
    });
    $("broken").replaceChildren(...list);
    $("repair-all").hidden = list.length < 2;
  }
  repair() {
    this.sim.faults.clear();
    this.sim.blown.clear();
    this.sim.trouble = null;
    this.sim.solve();
    this.hurts();
    this.changed();
  }

  /* Finding a fault */

  /** Breaks one thing without saying what, and starts looking. */
  hide() {
    const { circuit } = this.drawing;
    const loads = this.loads().filter((p) => howTo(circuit, p)?.length);
    const load = loads.find((p) => p.kind === "motor") ?? loads[0];
    if (!load) return this.ownHunt();
    const all = faults(circuit);
    for (let tries = 0; tries < 60; tries++) {
      const hidden = all[Math.floor(Math.random() * all.length)] as Suspect;
      const symptom = hidden.part?.kind === "supply" ? null : symptomOf(circuit, load, hidden);
      if (!symptom) continue;
      // With one possible cause there is nothing to look for.
      const finder = new Finder(circuit, load, symptom);
      if (finder.suspects.length > 1 && finder.next()) return this.seek(finder, hidden);
    }
    this.ownHunt();
  }
  /** The fault is on a real machine, and only the person there can measure. */
  ownHunt() {
    this.hunt = null;
    this.look = { blind: true };
    const loads = this.loads().filter((p) => howTo(this.drawing.circuit, p) !== null);
    const what = make("select", "", { id: "hunt-load" });
    what.append(...loads.map((p) => make("option", `${p.label}, ${p.name}`, { value: p.id })));
    const how = make("select", "", { id: "hunt-symptom" });
    how.append(...Object.entries(SYMPTOM).map(([value, text]) => make("option", text, { value })));
    const go = button("Start looking", () => this.seek(new Finder(this.drawing.circuit, loads.find((p) => p.id === what.value) as Part, how.value as Symptom), null), { class: "push" });
    $("panel-find").replaceChildren(
      make("h3", "What is wrong with your machine?"),
      labelled("This part", what),
      labelled("What it does", how),
      make("p", "Only measure on live equipment if you are trained for it. Otherwise ask someone who is.", { class: "careful" }),
      row(
        go,
        button("Back to the practice fault", () => this.hide(), { class: "flat" }),
      ),
    );
    if (!loads.length) $("panel-find").replaceChildren(make("h3", "Nothing here can be switched on yet."), make("p", "Check the reading first. Power has no way to reach any part."));
    this.paint();
  }
  private seek(finder: Finder, hidden: Suspect | null) {
    this.hunt = { finder, hidden, check: finder.next(), last: "", solved: false };
    this.look = { blind: true };
    this.huntPanel();
  }
  private huntPanel() {
    const hunt = this.hunt as Hunt;
    const { finder, hidden, check } = hunt;
    const left = finder.suspects.length;
    const total = faults(this.drawing.circuit).length;
    this.look.suspects = hunt.solved ? new Set() : new Set(finder.suspects.map((s) => s.suspect.id));
    this.look.chosen = null;
    const panel = $("panel-find");
    const parts: HTMLElement[] = [];
    if (hunt.solved || !check || left <= 1) {
      const names = finder.suspects.map((s) => finder.name(s.suspect));
      const found = hidden ? finder.name(hidden) : names.length ? names.slice(0, 4).join(", or ") : "";
      parts.push(make("h3", found ? `It is ${found}.` : "Those answers don't fit one fault."));
      const count = finder.checks.length;
      parts.push(
        make(
          "p",
          found
            ? count
              ? `Found with ${count} ${count === 1 ? "check" : "checks"}, out of ${total} things that can break.`
              : "You found it yourself."
            : "Two things may be broken, or the drawing was not read right.",
        ),
      );
      if (hidden) {
        this.sim.faults.set(hidden.id, hidden.fault);
        this.sim.solve();
        this.look = {};
        parts.push(
          row(
            button(
              "Repair it",
              () => {
                this.repair();
                this.go("use");
              },
              { class: "push" },
            ),
            button("Hide another fault", () => this.hide2(), { class: "flat" }),
          ),
        );
      } else {
        parts.push(make("p", "Switch the machine off and lock it before you touch anything.", { class: "careful" }));
        parts.push(row(button("Start again", () => this.ownHunt(), { class: "flat" })));
      }
      if (hidden) parts.push(own(() => this.ownHunt()));
      panel.replaceChildren(...parts);
      return this.paint();
    }
    const it = capital(called(finder.load));
    const does = { "no-start": "doesn't start", "no-hold": "stops when you let go", "no-stop": "doesn't stop", "always-on": "starts by itself" }[finder.symptom];
    parts.push(make("h3", `${it} ${does}.`));
    const bar = make("div", "", { class: "left", role: "img", "aria-label": `${left} of ${total} possible causes left` });
    bar.append(make("i", "", { style: `transform:scaleX(${left / total})` }), make("span", `${left} possible causes left`));
    parts.push(bar);
    if (hunt.last) parts.push(make("p", hunt.last, { class: "last" }));
    const box = make("div", "", { class: "check" });
    box.append(make("p", finder.setup), make("p", finder.question(check), { class: "headline" }));
    parts.push(box);
    const reply = (yes: boolean, text: string) => {
      finder.answer(check, yes);
      hunt.last = text;
      hunt.check = finder.next();
      this.huntPanel();
      ($("panel-find").querySelector("button") as HTMLElement | null)?.focus({ preventScroll: true });
    };
    if (hidden) {
      parts.push(
        row(
          button(
            check.kind === "see" ? `Look at ${check.part.label}` : "Measure",
            () => {
              const yes = finder.measure(check, hidden);
              if (check.kind === "see") return reply(yes, `${yes ? "Yes" : "No"}: ${called(check.part)} ${yes ? "works" : "is off"}.`);
              const volts = Math.round(finder.volts(check, hidden));
              reply(yes, `The meter showed ${volts} V.`);
              this.meter(check, `${volts} V`);
            },
            { class: "push" },
          ),
        ),
        make("p", "Or press the part or wire that you think is broken.", { class: "small" }),
        own(() => this.ownHunt()),
      );
    } else
      parts.push(
        row(
          button("Yes", () => reply(true, `Yes: ${finder.question(check)}`), { class: "push" }),
          button("No", () => reply(false, `No: ${finder.question(check)}`), { class: "push" }),
          button(
            "I can't check that",
            () => {
              finder.skip(check);
              hunt.last = "";
              hunt.check = finder.next();
              this.huntPanel();
            },
            { class: "flat" },
          ),
        ),
        row(button("Start again", () => this.ownHunt(), { class: "flat" })),
      );
    panel.replaceChildren(...parts);
    if (check.kind === "see") {
      this.look.chosen = check.part.id;
      this.look.probe = null;
      this.show(middle(check.part));
    } else this.meter(check, "?");
    this.paint();
  }
  private hide2() {
    this.repair();
    this.hide();
  }
  private meter(check: Check, text: string) {
    const { finder } = this.hunt as Hunt;
    if (check.kind !== "measure" || !this.look.blind) return;
    const at = check.part.ends[check.end] as Point;
    this.look.probe = { at, to: finder.against?.ends[0] ?? at, text };
    this.show(at);
    this.paint();
    if (text === "?") return;
    // Show what the meter says for a moment, then go on to the next place.
    const now = this.hunt?.check;
    setTimeout(() => this.hunt?.check === now && now?.kind === "measure" && this.meter(now, "?"), 1500);
  }

  /* Correcting the reading */

  private edit(change: (c: Circuit) => void, follow = false) {
    const next = clone(this.drawing.circuit);
    this.undo = [...this.undo.slice(-40), this.drawing.circuit];
    change(next);
    this.unsaved = true;
    if (follow && !this.byHand) Object.assign(next, trace(this.drawing.gray, next.parts));
    this.replace(next);
  }
  private replace(circuit: Circuit) {
    this.drawing.circuit = circuit;
    this.sim = new Sim(circuit);
    this.fixPanel();
  }
  private use(tool: typeof this.tool) {
    this.tool = this.tool === tool ? "pick" : tool;
    this.look.draft = null;
    this.look.chosen = null;
    this.fixPanel();
  }
  private fixPanel() {
    const { circuit } = this.drawing;
    const empty = !circuit.parts.length;
    if (empty && this.tool === "pick") this.tool = "box";
    this.look = { ...this.look, reading: true, blind: true, path: [] };
    this.board.style.touchAction = this.tool === "box" ? "none" : "";
    const parts: HTMLElement[] = [];
    const list = doubts(circuit);
    if (empty) parts.push(make("h3", "Mark the first symbol."), make("p", "Do this for each symbol, one by one. The supplies count too, such as L and N."));
    else parts.push(make("h3", list.length ? `${list.length} ${list.length === 1 ? "thing needs" : "things need"} a look.` : "Nothing looks wrong."));
    if (list.length && !empty) {
      const items = make("ul", "", { class: "doubts" });
      items.append(
        ...list.slice(0, 12).map(({ text, part }) => {
          const item = make("li");
          item.append(part ? button(text, () => this.choose(part), { class: "plain" }) : make("span", text));
          return item;
        }),
      );
      parts.push(items);
    } else if (!empty) parts.push(make("p", "Compare it with the drawing yourself before you trust it. Press a part or a wire to change it."));
    const tool = (name: "box" | "join", text: string) => button(text, () => this.use(name), { class: "flat", "aria-pressed": String(this.tool === name) });
    const back = button(
      "Undo",
      () => {
        const was = this.undo.pop();
        this.look.chosen = null;
        if (was) this.replace(was);
      },
      { class: "flat" },
    );
    back.disabled = !this.undo.length;
    parts.push(row(tool("box", "Add a part"), tool("join", "Add a wire"), back));
    if (this.tool === "box")
      parts.push(
        make("p", "Drag a box around one symbol. The wires should cross the edge of the box.", { class: "hint" }),
        row(button("Put a box in the middle", () => this.addPart([circuit.width / 2 - 25, circuit.height / 2 - 32, 50, 64]), { class: "flat" })),
      );
    if (this.tool === "join") parts.push(...this.joinForm());
    const part = circuit.parts.find((p) => p.id === this.look.chosen);
    const wire = this.sim.net.edges.find((e) => e.wire?.id === this.look.chosen)?.wire;
    if (part) parts.push(this.partForm(part));
    else if (wire && this.tool === "pick")
      parts.push(
        make("p", `This is ${nameOf(circuit, { id: wire.id, fault: "open", wire: wire.id })}.`),
        row(
          button(
            "Remove this wire",
            () => {
              this.byHand = true;
              this.look.chosen = null;
              this.edit((c) => {
                const id = wire.id.split(".")[0];
                // Other pieces of the same wire stay.
                const rest = this.sim.net.edges.filter((e) => e.wire && e.wire.id !== wire.id && e.wire.id.split(".")[0] === id);
                c.wires = [...c.wires.filter((w) => w.id !== id), ...rest.map((e, i) => ({ id: `${id}-${i}`, path: e.wire?.path as Point[] }))];
              });
            },
            { class: "flat" },
          ),
          button("Cancel", () => this.choose(""), { class: "flat" }),
        ),
      );
    else if (this.tool === "pick" && circuit.parts.length) {
      const pick = make("select", "", { id: "fix-part" });
      pick.append(make("option", "Choose a part", { value: "" }), ...circuit.parts.map((p) => make("option", `${p.label}, ${p.name}`, { value: p.id })));
      pick.addEventListener("change", () => this.choose(pick.value));
      parts.push(labelled("Change a part", pick));
    }
    parts.push(
      row(
        button(
          "Follow the wires again",
          () => {
            this.byHand = false;
            this.edit(() => {}, true);
            toast(`${this.drawing.circuit.wires.length} wires found.`);
          },
          { class: "flat" },
        ),
        button("Done, switch it on", () => this.go("use"), { class: "push" }),
      ),
    );
    $("panel-fix").replaceChildren(...parts);
    this.paint();
  }
  private choose(id: string) {
    this.tool = "pick";
    this.look.chosen = id || null;
    const part = this.drawing.circuit.parts.find((p) => p.id === id);
    if (part) this.show(middle(part));
    this.fixPanel();
    if (part) $("part-label")?.focus({ preventScroll: true });
  }
  private addPart(box: Part["box"]) {
    const { circuit } = this.drawing;
    let n = circuit.parts.length + 1;
    while (circuit.parts.some((p) => p.id === `p${n}`)) n++;
    const kind: Kind = "contact-no";
    const part: Part = { id: `p${n}`, kind, label: "?", name: "New part", box: box.map(Math.round) as Part["box"], ends: guess(kind, box) };
    this.tool = "pick";
    this.look.draft = null;
    this.look.chosen = part.id;
    this.edit((c) => c.parts.push(part), true);
    $("part-label")?.focus({ preventScroll: true });
  }
  private partForm(part: Part) {
    const form = make("form", "", { class: "part-form", autocomplete: "off" });
    const field = (id: string, name: string, value: string, more: Record<string, string> = {}) => {
      const input = make("input", "", { id: `part-${id}`, type: "text", ...more });
      input.value = value;
      return [labelled(name, input), input] as const;
    };
    const kind = make("select", "", { id: "part-kind" });
    kind.append(...Object.entries(KINDS).map(([value, { name }]) => make("option", name, { value })));
    kind.value = part.kind;
    const number = { type: "number", step: "any", min: "0" };
    const [labelRow, label] = field("label", "Label on the drawing", part.label === "?" ? "" : part.label, { maxlength: "20", required: "" });
    const [nameRow, name] = field("name", "What it is", part.name === "New part" ? "" : part.name, { maxlength: "60" });
    const [voltsRow, volts] = field("volts", "Volts", part.volts?.toString() ?? "", { ...number, max: "1000" });
    const [phaseRow, phase] = field("phase", "Phase, in degrees", part.phase?.toString() ?? "", { ...number, min: "-360", max: "360" });
    const [secondsRow, seconds] = field("seconds", "Delay, in seconds", part.seconds?.toString() ?? "3", { ...number, max: "3600" });
    const fits = () => {
      const k = kind.value as Kind;
      voltsRow.hidden = k !== "supply" && !(isLoad(k) && k !== "motor");
      phaseRow.hidden = k !== "supply";
      secondsRow.hidden = k !== "timer";
    };
    fits();
    kind.addEventListener("change", fits);
    form.append(labelled("Kind", kind), labelRow, nameRow, voltsRow, phaseRow, secondsRow);
    form.append(
      row(
        make("button", "Save this part", { type: "submit", class: "push" }),
        button(
          "Delete it",
          () => {
            this.look.chosen = null;
            this.edit((c) => {
              c.parts = c.parts.filter((p) => p.id !== part.id);
            }, true);
          },
          { class: "flat" },
        ),
        button("Cancel", () => this.choose(""), { class: "flat" }),
      ),
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const k = kind.value as Kind;
      const other = KINDS[k].ends !== KINDS[part.kind].ends;
      this.look.chosen = null;
      this.edit((c) => {
        const p = c.parts.find((q) => q.id === part.id) as Part;
        p.kind = k;
        p.label = label.value.trim();
        p.name = name.value.trim() || (KINDS[k].name.split(",")[0] as string);
        if (other) p.ends = guess(k, p.box);
        const set = (key: "volts" | "phase" | "seconds", input: HTMLInputElement, used: boolean) => {
          if (used && input.value !== "") p[key] = Number(input.value);
          else delete p[key];
        };
        set("volts", volts, !voltsRow.hidden);
        set("phase", phase, !phaseRow.hidden);
        set("seconds", seconds, !secondsRow.hidden);
        if (k === "supply") p.volts ??= 0;
      }, other);
      toast(`Saved ${label.value.trim()}.`);
    });
    return form;
  }
  private joinForm() {
    const spots = this.drawing.circuit.parts.flatMap((p) => p.ends.map((at, end) => ({ at, name: capital(placeOf(this.drawing.circuit, p, end)) })));
    const pick = (id: string) => {
      const list = make("select", "", { id });
      list.append(...spots.map((s, i) => make("option", s.name, { value: String(i) })));
      return list;
    };
    const [from, to] = [pick("join-from"), pick("join-to")];
    return [
      make("p", this.look.draft?.from ? "Now press the other place." : "Press the two places on the drawing that a wire should join. Or choose them here.", { class: "hint" }),
      labelled("From", from),
      labelled("To", to),
      row(button("Join them", () => from.value !== to.value && this.join(spots[Number(from.value)]?.at as Point, spots[Number(to.value)]?.at as Point), { class: "flat" })),
    ];
  }
  private join(from: Point, to: Point) {
    this.byHand = true;
    this.look.draft = null;
    let n = 1;
    while (this.drawing.circuit.wires.some((w) => w.id === `m${n}`)) n++;
    this.edit((c) => c.wires.push({ id: `m${n}`, path: [from, to] }));
  }
  /** The nearest place where a wire can start: a connection, or anywhere on a wire. */
  private snap(p: Point, reach: number): Point {
    let best = { gap: reach, at: p };
    for (const at of this.sim.net.nodes) {
      const gap = Math.hypot(at[0] - p[0], at[1] - p[1]) * 0.6;
      if (gap < best.gap) best = { gap, at };
    }
    for (const { wire } of this.sim.net.edges)
      wire?.path.forEach((b, i) => {
        const a = wire.path[i - 1];
        if (!a) return;
        const { gap, at } = along(p, a, b);
        if (gap < best.gap) best = { gap, at: [a[0] + (b[0] - a[0]) * at, a[1] + (b[1] - a[1]) * at] };
      });
    return best.at;
  }

  /* The drawing under the finger */

  private place(e: PointerEvent): { p: Point; reach: number } {
    const box = this.board.getBoundingClientRect();
    const scale = this.drawing.circuit.width / box.width;
    return { p: [(e.clientX - box.left) * scale, (e.clientY - box.top) * scale], reach: (e.pointerType === "mouse" ? 8 : 22) * scale };
  }
  private partAt([x, y]: Point, reach: number, fits: (p: Part) => boolean = () => true): Part | null {
    let best: { part: Part; gap: number } | null = null;
    for (const part of this.drawing.circuit.parts) {
      if (!fits(part)) continue;
      const [bx, by, w, h] = part.box;
      const gap = Math.hypot(Math.max(bx - x, 0, x - bx - w), Math.max(by - y, 0, y - by - h));
      if (gap <= reach && gap < (best?.gap ?? 1e9)) best = { part, gap };
    }
    return best?.part ?? null;
  }
  private wireAt(p: Point, reach: number): string | null {
    let best = { gap: reach, id: null as string | null };
    for (const { wire } of this.sim.net.edges)
      wire?.path.forEach((b, i) => {
        const a = wire.path[i - 1];
        const gap = a ? along(p, a, b).gap : 1e9;
        if (gap < best.gap) best = { gap, id: wire.id };
      });
    return best.id;
  }
  private down(e: PointerEvent) {
    if (e.button || this.finger) return;
    const { p, reach } = this.place(e);
    this.finger = { id: e.pointerId, from: p };
    if (this.mode === "use") {
      const part = this.partAt(p, reach, (q) => isHand(q.kind));
      if (part?.kind.startsWith("button")) {
        this.finger.part = part;
        this.board.setPointerCapture(e.pointerId);
        this.hold(part.label, true);
      }
    } else if (this.mode === "fix" && this.tool === "box") this.board.setPointerCapture(e.pointerId);
  }
  private move(e: PointerEvent) {
    const { p, reach } = this.place(e);
    if (this.mode === "fix" && this.tool === "box" && this.finger) {
      const [a, b] = [this.finger.from, p];
      this.look.draft = { box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])] };
      return this.paint();
    }
    if (this.look.draft?.from) {
      this.look.draft.to = p;
      this.paint();
    }
    if (e.pointerType !== "mouse") return;
    const part = this.partAt(p, reach);
    const useful = this.mode === "use" ? part && (isHand(part.kind) || isLoad(part.kind)) : part || this.wireAt(p, reach);
    this.board.style.cursor = this.mode === "fix" && this.tool === "box" ? "crosshair" : useful ? "pointer" : "";
    this.name(part, e);
  }
  private up(e: PointerEvent, done: boolean) {
    const finger = this.finger;
    if (finger?.id !== e.pointerId) return;
    this.finger = null;
    if (finger.part) return this.hold(finger.part.label, false);
    const { p, reach } = this.place(e);
    if (this.mode === "fix" && this.tool === "box") {
      const box = this.look.draft?.box;
      if (done && box && box[2] > 12 && box[3] > 12) this.addPart(box);
      else {
        this.look.draft = null;
        this.paint();
      }
      return;
    }
    if (!done || Math.hypot(p[0] - finger.from[0], p[1] - finger.from[1]) > reach) return;
    this.tap(p, reach);
  }
  private tap(p: Point, reach: number) {
    const part = this.partAt(p, reach);
    const wire = part && this.inside(part, p) ? null : this.wireAt(p, reach);
    const id = wire ?? part?.id ?? null;
    if (this.mode === "use") {
      if (part && isHand(part.kind)) this.hold(part.label, !this.sim.held.has(part.label));
      else if (part && isLoad(part.kind)) {
        this.load = this.loads().find((q) => q.label === part.label) as Part;
        this.said = "";
        $("answer").classList.remove("kept");
        this.tell(true);
        this.paint();
      }
    } else if (this.mode === "break" && id) {
      const now = this.sim.faults.get(id);
      const sticks = !wire && part && (isHand(part.kind) || part.kind.startsWith("contact"));
      this.hurt(id, !now ? "open" : now === "open" && sticks ? "stuck" : null);
    } else if (this.mode === "find" && id && this.hunt?.hidden && !this.hunt.solved) {
      if (id === this.hunt.hidden.id) {
        this.hunt.solved = true;
        toast("Yes, that's the one.");
        this.huntPanel();
      } else toast(`${wire ? "That wire" : (part as Part).label} is fine.`);
    } else if (this.mode === "fix" && this.tool === "join") {
      const at = this.snap(p, reach * 2);
      if (this.look.draft?.from) this.join(this.look.draft.from, at);
      else {
        this.look.draft = { from: at };
        this.fixPanel();
      }
    } else if (this.mode === "fix") {
      this.look.chosen = id;
      this.fixPanel();
    }
  }
  private inside = ({ box: [x, y, w, h] }: Part, p: Point) => p[0] >= x && p[0] <= x + w && p[1] >= y && p[1] <= y + h;

  /** The name of the part under the mouse. */
  private name(part: Part | null, e?: PointerEvent) {
    const tip = $("tip");
    tip.classList.toggle("on", Boolean(part));
    if (!part || !e) return;
    const box = $("paper").getBoundingClientRect();
    tip.textContent = `${part.label}, ${part.name}`;
    const x = Math.min(e.clientX - box.left + 16, box.width - tip.offsetWidth - 8);
    tip.style.transform = `translate(${x}px, ${e.clientY - box.top + 20}px)`;
  }

  /* Drawing */

  /** Scrolls a zoomed drawing so that a place on it can be seen. */
  private show([x, y]: Point, now = false) {
    const view = $("scroller");
    const scale = this.board.clientWidth / this.drawing.circuit.width;
    view.scrollTo({ left: x * scale - view.clientWidth / 2, top: y * scale - view.clientHeight / 2, behavior: calm || now ? "auto" : "smooth" });
  }
  private scale(by: number) {
    this.zoom = Math.max(1, Math.min(4, this.zoom * by));
    const view = $("scroller");
    const middleOf = [(view.scrollLeft + view.clientWidth / 2) / view.scrollWidth, (view.scrollTop + view.clientHeight / 2) / view.scrollHeight];
    this.fit();
    view.scrollTo(view.scrollWidth * (middleOf[0] as number) - view.clientWidth / 2, view.scrollHeight * (middleOf[1] as number) - view.clientHeight / 2);
  }
  private fit() {
    if (!this.drawing) return;
    const { width, height } = this.drawing.circuit;
    const view = $("scroller");
    // On a phone the whole sheet would be too small to press, so it starts larger and slides.
    // On a computer the sheet, the bar above it and the buttons below it fit on one screen.
    const base = phone.matches ? Math.max(view.clientWidth, width * 0.52) : Math.min(view.clientWidth, (Math.max(420, innerHeight - 210) * width) / height);
    const wide = Math.round(base * this.zoom);
    const sheet = $("sheet");
    sheet.style.width = `${wide}px`;
    sheet.style.aspectRatio = `${width} / ${height}`;
    $<HTMLButtonElement>("zoom-out").disabled = this.zoom <= 1;
    $<HTMLButtonElement>("zoom-in").disabled = this.zoom >= 4;
    const sharp = Math.min(wide * Math.min(devicePixelRatio, 2), 2600);
    this.board.width = sharp;
    this.board.height = (sharp * height) / width;
    this.paint();
  }
  /** The page changed its colours. */
  retint() {
    if (!this.drawing) return;
    const { picture, circuit } = this.drawing;
    const ink = inkOf(picture, circuit.width, circuit.height, tint().ink);
    ink.id = "ink";
    ink.setAttribute("aria-hidden", "true");
    $("ink").replaceWith(ink);
    this.paint();
  }
  paint() {
    this.dirty = true;
    this.frame(performance.now());
  }
  private waiting = 0;
  private frame = (now: number) => {
    this.waiting = 0;
    if (!this.seen || !this.drawing) return;
    if (this.dirty || !this.painter.still) {
      this.dirty = false;
      const g = this.board.getContext("2d");
      if (!g) return;
      const scale = this.board.width / this.drawing.circuit.width;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.board.width, this.board.height);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      this.painter.draw(g, this.sim, now / 1000, this.look);
    }
    // With reduced motion a new picture is drawn only when something really changed.
    if (!this.waiting && !this.painter.still && !calm) this.waiting = requestAnimationFrame(this.frame);
  };
}

const row = (...items: HTMLElement[]) => {
  const box = make("div", "", { class: "row" });
  box.append(...items);
  return box;
};
const labelled = (text: string, field: HTMLElement) => {
  const box = make("div", "", { class: "field" });
  box.append(make("label", text, { for: field.id }), field);
  return box;
};
const own = (go: () => void) => {
  const box = make("p", "", { class: "own" });
  box.append(button("Look for a fault on your real machine", go, { class: "plain" }));
  return box;
};
