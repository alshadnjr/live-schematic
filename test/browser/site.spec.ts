import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { faults } from "../../src/find.ts";

// Reduced motion keeps these tests quick. The tests named "moving" run with every animation on.
test.beforeEach(({ page }, info) => page.emulateMedia({ reducedMotion: info.title.startsWith("moving") ? "no-preference" : "reduce" }));

const problems = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }, info) => {
  const list: string[] = [];
  const allowed = info.title.includes("Claude reads") ? /^(http:\/\/localhost:4173\/|data:|blob:|https:\/\/api\.anthropic\.com\/v1\/messages)/ : /^(http:\/\/localhost:4173\/|data:|blob:)/;
  problems.set(page, list);
  page.on("pageerror", (e) => list.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/WebGL|GL Driver/.test(m.text()) && list.push(m.text()));
  page.on("request", (r) => {
    if (!allowed.test(r.url())) list.push(`outside request: ${r.url()}`);
  });
});
test.afterEach(({ page }) => expect(problems.get(page)).toEqual([]));

const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).first();
const hand = (page: Page, label: string) => page.locator(`.hand[data-label="${label}"]`);
const headline = (page: Page) => page.locator("#headline");
async function open(page: Page) {
  await page.goto("./");
  await expect(page.locator(".hero.ready")).toBeVisible();
}
const examples = (page: Page, name: string) => page.locator("#examples").getByRole("button", { name }).click();
const parts = (id: string) => JSON.parse(readFileSync(`examples/${id}.json`, "utf8"));

test("moving: Start on the opening scene runs the motor, and Stop stops it", async ({ page }) => {
  await open(page);
  await press(page, "Start this motor").click();
  await expect(press(page, "Stop this motor")).toBeVisible();
  await expect(page.locator("#hero-note")).toContainText("The motor runs");
  await press(page, "Stop this motor").click();
  await expect(press(page, "Start this motor")).toBeVisible();
});

test("use it: start, hold and stop, with mouse and keyboard", async ({ page }) => {
  await open(page);
  await expect(headline(page)).toHaveText("The pump motor M1 is off.");
  await expect(page.locator("#next")).toHaveText("Press the start button S1.");
  await hand(page, "S1").click();
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
  await expect(page.locator("#loads [data-on]")).toHaveText(["M1", "K1", "H1"]);
  await hand(page, "S0").focus();
  await page.keyboard.press("Enter");
  await expect(headline(page)).toHaveText("The pump motor M1 is off.");
  await expect(hand(page, "S0")).not.toHaveClass(/down/);
  await hand(page, "S1").focus();
  await page.keyboard.down(" ");
  await expect(hand(page, "S1")).toHaveClass(/down/);
  await page.keyboard.up(" ");
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
  await hand(page, "F2").click();
  await expect(hand(page, "F2")).toHaveAttribute("aria-pressed", "true");
  await expect(headline(page)).toHaveText("The pump motor M1 is off.");
  await expect(page.locator("#next")).toContainText("elease the overload trip F2");
});

/** Presses a place on the drawing, given in pixels of the drawing. */
async function tap(page: Page, x: number, y: number) {
  const spot = await page.locator("#live").evaluate(
    (canvas, [px, py]) => {
      const view = document.getElementById("scroller") as HTMLElement;
      const scale = canvas.clientWidth / 1600;
      view.scrollTo({ left: (px as number) * scale - view.clientWidth / 2, top: (py as number) * scale - view.clientHeight / 2, behavior: "instant" });
      canvas.closest(".scroller")?.scrollIntoView({ block: "center", behavior: "instant" });
      const box = canvas.getBoundingClientRect();
      return { x: box.left + (px as number) * scale, y: box.top + (py as number) * scale };
    },
    [x, y],
  );
  await page.mouse.click(spot.x, spot.y);
}
const at = (id: string, label: string, kind: string) => {
  const [x, y, w, h] = parts(id).parts.find((p: { label: string; kind: string }) => p.label === label && p.kind === kind).box;
  return [x + w / 2, y + h / 2] as const;
};

test("the drawing itself can be pressed, asked and zoomed", async ({ page }) => {
  await open(page);
  await tap(page, ...at("motor-starter", "S1", "button-no"));
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
  await tap(page, ...at("motor-starter", "H2", "lamp"));
  await expect(headline(page)).toHaveText("The stopped lamp H2 is off.");
  const wide = () => page.locator("#live").evaluate((c) => c.clientWidth);
  const before = await wide();
  await press(page, "Make the drawing larger").click();
  expect(await wide()).toBeGreaterThan(before * 1.4);
  await press(page, "Make the drawing smaller").click();
  expect(Math.abs((await wide()) - before)).toBeLessThan(3);
  await expect(press(page, "Make the drawing smaller")).toBeDisabled();
});

test("the other examples: the gate turns back, and the conveyor waits for its horn", async ({ page }) => {
  await open(page);
  await examples(page, "Gate");
  await expect(page.locator("#drawing-name")).toHaveText("Gate, open and close");
  await hand(page, "S1").click();
  await expect(headline(page)).toHaveText("The gate motor M1 is running.");
  await examples(page, "Conveyor");
  await hand(page, "S1").click();
  await expect(page.locator("#why")).toContainText("still counting");
  await expect(headline(page)).toHaveText("The conveyor motor M1 is running.");
  await page.locator("#loads").getByRole("button", { name: "H1" }).click();
  await expect(headline(page)).toHaveText("The warning horn H1 is off.");
});

test("questions: a part, nothing, something unknown, and unsafe text", async ({ page }) => {
  await open(page);
  const field = page.getByLabel("Or ask in your own words");
  await field.fill("why is K1 not pulling in?");
  await field.press("Enter");
  await expect(headline(page)).toHaveText("The motor contactor K1 is off.");
  await field.fill(" ");
  await press(page, "Ask").click();
  await expect(field).toBeFocused();
  await field.fill("<img src=x onerror=alert(1)>");
  await press(page, "Ask").click();
  await expect(headline(page)).toHaveText("Which part do you mean?");
  await expect(page.locator("#why")).toContainText("M1, K1, H1, H2");
  await hand(page, "S1").click();
  await expect(page.locator("#loads [data-on]")).toHaveCount(3);
});

test("break it: on the drawing, from the list, a short circuit, and repair", async ({ page }) => {
  await open(page);
  await press(page, "Break it").click();
  await tap(page, ...at("motor-starter", "K1", "coil"));
  await expect(page.locator("#broken li")).toContainText("The motor contactor K1 (no connection)");
  await hand(page, "S1").click();
  await expect(page.locator("#why")).toContainText("should pull in, but it doesn't");
  await page.getByLabel("Or choose it here").selectOption({ label: "S1, Start button" });
  await page.getByLabel("What breaks").selectOption({ label: "It is stuck closed" });
  await press(page, "Break").click();
  await expect(page.locator("#broken li")).toHaveCount(2);
  await press(page, "Repair everything").click();
  await expect(page.locator("#broken li")).toHaveCount(0);
  await examples(page, "Gate");
  await press(page, "Break it").click();
  // Both locks welded shut: now both contactors can pull in at once.
  for (const lock of ["K1, Lock", "K2, Lock"]) {
    await page.getByLabel("Or choose it here").selectOption({ label: lock });
    await page.getByLabel("What breaks").selectOption({ label: "It is stuck closed" });
    await press(page, "Break").click();
  }
  await hand(page, "S1").click();
  await hand(page, "S2").click();
  await expect(headline(page)).toHaveText("Short circuit.");
  await press(page, "Start again").click();
  await expect(headline(page)).toHaveText("The gate motor M1 is off.");
});

test("find a hidden fault with checks, or by guessing", async ({ page }) => {
  await open(page);
  await press(page, "Find a fault").click();
  const panel = page.locator("#panel-find");
  await expect(panel.locator("h3")).toContainText("The pump motor M1");
  for (let i = 0; i < 9 && (await panel.locator(".check").count()); i++) await panel.locator(".push").click();
  await expect(panel.locator("h3")).toContainText(/^It is /);
  await expect(panel).toContainText(/Found with \d checks?/);
  await press(page, "Hide another fault").click();
  await expect(panel.locator(".check")).toBeVisible();
  for (let i = 0; i < 9 && (await panel.locator(".check").count()); i++) await panel.locator(".push").click();
  await press(page, "Repair it").click();
  await hand(page, "S1").click();
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
  // The same fault every time, so that the guess is right.
  await page.evaluate(() => {
    Math.random = () => 0.05;
  });
  await press(page, "Find a fault").click();
  await tap(page, ...at("motor-starter", "M1", "motor"));
  await expect(page.locator("#toast")).toHaveText("M1 is fine.");
  await tap(page, ...at("motor-starter", "F1", "fuse"));
  await expect(page.locator("#toast")).toHaveText("Yes, that's the one.");
  await expect(panel.locator("h3")).toHaveText("It is the main fuse F1 (no connection).");
});

test("find a fault on a real machine: yes, no, can't check, and answers that don't fit", async ({ page }) => {
  await open(page);
  await press(page, "Find a fault").click();
  await press(page, "Look for a fault on your real machine").click();
  await page.getByLabel("This part").selectOption({ label: "M1, Pump motor" });
  await page.getByLabel("What it does").selectOption({ label: "It doesn't start" });
  await press(page, "Start looking").click();
  const question = page.locator("#panel-find .check .headline");
  await expect(question).toHaveText("Is the motor contactor K1 pulled in?");
  await press(page, "I can't check that").click();
  await expect(question).not.toHaveText("Is the motor contactor K1 pulled in?");
  for (let i = 0; i < 9 && (await question.count()); i++) await press(page, i % 2 ? "Yes" : "No").click();
  await expect(page.locator("#panel-find h3")).toContainText(/It is|don't fit/);
  await press(page, "Start again").click();
  await press(page, "Back to the practice fault").click();
  await expect(question).toBeVisible();
});

test("edit: change a part, remove and add a wire, undo, add a part", async ({ page }) => {
  await open(page);
  await press(page, "Edit").click();
  const title = page.locator("#panel-fix h3");
  await expect(title).toHaveText("Nothing looks wrong.");
  await tap(page, ...at("motor-starter", "K1", "coil"));
  await page.getByLabel("Label on the drawing").fill("K7");
  await press(page, "Save this part").click();
  await expect(title).toContainText("need a look");
  await press(page, "Undo").click();
  await expect(title).toHaveText("Nothing looks wrong.");
  await page.getByLabel("Change a part").selectOption({ label: "H1, Running lamp" });
  await expect(page.getByLabel("What it is")).toHaveValue("Running lamp");
  await press(page, "Delete it").click();
  await press(page, "Undo").click();
  const wire = parts("motor-starter").wires.find((w: { path: number[][] }) => Math.abs((w.path[0]?.[0] ?? 0) - 940) < 12 && Math.abs((w.path.at(-1)?.[0] ?? 0) - 940) < 12);
  const [a, b] = [wire.path[0], wire.path.at(-1)];
  await tap(page, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  await press(page, "Remove this wire").click();
  await expect(title).toContainText("a look");
  await press(page, "Add a wire").click();
  await tap(page, a[0], a[1]);
  await tap(page, b[0], b[1]);
  await expect(title).toHaveText("Nothing looks wrong.");
  await press(page, "Add a wire").click();
  await press(page, "Add a part").click();
  await press(page, "Put a box in the middle").click();
  await expect(page.getByLabel("Label on the drawing")).toBeFocused();
  await press(page, "Delete it").click();
  await press(page, "Follow the wires again").click();
  await expect(page.locator("#toast")).toHaveText("33 wires found.");
  await press(page, "Done, switch it on").click();
  await hand(page, "S1").click();
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
});

test("your own drawing: a PDF page, parts marked by hand, saved and opened again", async ({ page, isMobile }) => {
  await open(page);
  await page.locator("#file").setInputFiles("test/browser/two-pages.pdf");
  await page.getByLabel("Page, from 1 to 2").fill("2");
  await press(page, "Open this page").click();
  await expect(page.locator(".preview")).toBeVisible();
  await press(page, "Mark the parts myself").click();
  await expect(page.locator("#drawing-note")).toHaveText("Your drawing");
  await expect(page.locator("#panel-fix h3")).toHaveText("Mark the first symbol.");
  await expect(press(page, "Add a part")).toHaveAttribute("aria-pressed", "true");
  if (isMobile) await press(page, "Put a box in the middle").click();
  else {
    const canvas = page.locator("#live");
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox()) as { x: number; y: number; width: number };
    const k = box.width / 1600;
    await page.mouse.move(box.x + 590 * k, box.y + 785 * k);
    await page.mouse.down();
    await page.mouse.move(box.x + 650 * k, box.y + 860 * k, { steps: 4 });
    await page.mouse.up();
  }
  await page.getByLabel("Kind").selectOption("coil");
  await page.getByLabel("Label on the drawing").fill("K1");
  await press(page, "Save this part").click();
  const download = page.waitForEvent("download");
  await press(page, "Save").click();
  const path = await (await download).path();
  await page.reload();
  await expect(page.locator(".hero.ready")).toBeVisible();
  await page.locator("#file").setInputFiles({ name: "mine.json", mimeType: "application/json", buffer: readFileSync(path) });
  await expect(page.locator("#drawing-name")).toHaveText("My drawing");
  await expect(page.locator("#loads button")).toHaveText(["K1"]);
});

test("files that can't be opened get a clear sentence", async ({ page }) => {
  await open(page);
  const say = page.locator("#file-problem");
  for (const [name, mimeType, content, text] of [
    ["a.json", "application/json", "no", "This file is damaged. It is not valid JSON."],
    ["a.json", "application/json", '{"parts":[]}', "This is not a Live Schematic file."],
    ["a.pdf", "application/pdf", "no", "This PDF can't be opened."],
    ["a.png", "image/png", "no", "This picture can't be opened."],
    ["a.txt", "text/plain", "no", "Use a PDF, a picture"],
  ] as const) {
    await page.locator("#file").setInputFiles({ name, mimeType, buffer: Buffer.from(content) });
    await expect(say).toContainText(text);
  }
  problems.set(
    page,
    (problems.get(page) ?? []).filter((p) => !/blob:/.test(p)),
  );
});

test("Claude reads the parts: the key goes only to Anthropic, and the wires are followed here", async ({ page }) => {
  let key = "";
  let sent = "";
  const { parts: list } = parts("motor-starter");
  const answer = JSON.stringify({
    name: "Pump",
    parts: list.map(({ kind, label, name, box, volts, phase }: Record<string, unknown>) => ({ kind, label, name, box, volts: volts ?? null, phase: phase ?? null, seconds: null })),
  });
  await page.route("https://api.anthropic.com/**", async (route) => {
    const request = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    key = request.headers()["x-api-key"] ?? request.headers().authorization ?? "";
    sent = request.postData() ?? "";
    if (key.includes("wrong")) return route.fulfill({ status: 401, headers, json: { type: "error", error: { type: "authentication_error", message: "no" } } });
    const events = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: answer } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ];
    return route.fulfill({ status: 200, headers: { ...headers, "content-type": "text/event-stream" }, body: events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("") });
  });
  await open(page);
  await page.locator("#file").setInputFiles("examples/motor-starter.webp");
  await page.getByLabel("Claude API key").fill("wrong-key");
  await press(page, "Read the parts with Claude").click();
  await expect(page.locator("#opener [role=alert]")).toHaveText("Anthropic did not accept this key. Check it and try again.");
  await page.getByLabel("Claude API key").fill("not-a-real-key");
  await press(page, "Read the parts with Claude").click();
  await expect(page.locator("#panel-fix h3")).toHaveText("Nothing looks wrong.");
  await expect(page.locator("#drawing-name")).toHaveText("Pump");
  expect(key).toContain("not-a-real-key");
  expect(sent).toContain('"model":"claude-opus-5-6"');
  await press(page, "Done, switch it on").click();
  await hand(page, "S1").click();
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  expect(stored).not.toContain("not-a-real-key");
  problems.set(
    page,
    (problems.get(page) ?? []).filter((p) => !/api\.anthropic\.com|401/.test(p)),
  );
});

test("the menu, by keyboard only", async ({ page, isMobile }) => {
  await open(page);
  // The bar hides while reading down, so phones go up to the top for its button. Computers have the keys.
  const show = async () => {
    if (!isMobile) return page.keyboard.press("Control+k");
    await page.evaluate(() => scrollTo(0, 0));
    await press(page, /Menu/).click();
  };
  await show();
  const input = page.getByRole("combobox", { name: "Search the menu" });
  await expect(input).toBeFocused();
  await input.fill("zzz");
  await expect(page.getByText("Nothing here has that name.")).toBeVisible();
  await input.fill("hidden fault");
  await page.keyboard.press("Enter");
  await expect(page.locator("#commands")).toBeHidden();
  await expect(page.locator("#panel-find")).toBeVisible();
  for (const [words, seen] of [
    ["why won't", "#panel-answer"],
    ["break", "#panel-break"],
    ["edit", "#panel-fix"],
    ["press the buttons", "#hands"],
  ] as const) {
    await show();
    await input.fill(words);
    await page.keyboard.press("Enter");
    await expect(page.locator(seen)).toBeVisible();
  }
  await show();
  await input.fill("gate");
  await page.keyboard.press("Enter");
  await expect(page.locator("#drawing-name")).toHaveText("Gate, open and close");
  await show();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#command-1")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator("#commands")).toBeHidden();
});

test("blueprint is remembered, and copying works", async ({ page, context, browserName }) => {
  await open(page);
  const was = await page.locator("html").getAttribute("data-print");
  await page.locator("#print").click();
  const now = was === "blue" ? "white" : "blue";
  await expect(page.locator("html")).toHaveAttribute("data-print", now);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-print", now);
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator(".copy").first().click();
  await expect(page.locator("#toast")).toHaveClass(/on/);
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("npx skills add alshadnjr/live-schematic");
});

test("the score on the page is the recorded one, mistakes included", async ({ page }) => {
  const { wires, finder } = JSON.parse(readFileSync("site/src/score.json", "utf8"));
  await open(page);
  await expect(page.locator("#score-title")).toHaveText(`${wires.perfect} of ${wires.drawings} worn drawings, without one wrong wire.`);
  await expect(page.locator("#marks-text")).toContainText(`The ${wires.drawings - wires.perfect} crosses`);
  await expect(page.locator("#score-rows tr")).toHaveCount(finder.length);
});

test("moving: fits every width, and the scroll story plays", async ({ page, isMobile }) => {
  await open(page);
  for (const width of isMobile ? [320, 360, 430] : [768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(250);
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("main *, footer *, header *")]
        .filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest("svg, .sheet, #end-line"))
        .map((e) => e.outerHTML.slice(0, 80)),
    );
    expect(wide, `width ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const step = page.locator(".steps li");
  for (const [share, shown] of [
    [0.1, 0],
    [0.36, 1],
    [0.62, 2],
    [0.95, 3],
  ] as const) {
    await page.evaluate((part) => {
      const how = document.querySelector("#how") as HTMLElement;
      scrollTo({ top: how.offsetTop + (how.offsetHeight - innerHeight) * part, behavior: "instant" });
    }, share);
    await expect(step.nth(shown)).toHaveClass("here");
    await expect(step.nth(shown).locator("p")).toBeInViewport();
    await expect(page.locator(".steps li.here")).toHaveCount(1);
  }
});

for (const print of ["white", "blue"])
  test(`accessible in ${print}, in every mode, with reduced motion`, async ({ page }) => {
    await page.addInitScript((name) => localStorage.setItem("print", name), print);
    await open(page);
    for (const mode of ["Use it", "Break it", "Find a fault", "Edit"]) {
      await press(page, mode).click();
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
        mode,
      ).toEqual([]);
    }
  });

test("works without 3D", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error only the flat kind is left
    HTMLCanvasElement.prototype.getContext = function (kind: string, options: unknown) {
      return kind === "2d" ? real.call(this, kind, options) : null;
    };
  });
  await open(page);
  await expect(page.locator("#hero-note")).toContainText("can't show the 3D sheet");
  await hand(page, "S1").click();
  await expect(headline(page)).toHaveText("The pump motor M1 is running.");
});

test("moving: the words appear even when the example can't be loaded", async ({ page }) => {
  await page.route("**/*.webp", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator(".hero.ready")).toBeVisible();
  await expect(page.locator(".hero-text p")).toHaveCSS("opacity", "1");
  await expect(page.locator("html")).toHaveClass(/flat-hero/);
  problems.get(page)?.splice(0);
});

test("the first screen leads to the tool, and the words stay clear of the sheet", async ({ page }) => {
  await open(page);
  await press(page, "Try an example").click();
  await expect(page.locator("#desk")).toBeInViewport({ ratio: 0.3 });
  await page.evaluate(() => scrollTo(0, 0));
  await press(page, "Upload a drawing").click();
  await expect(page.locator("#drop")).toBeInViewport({ ratio: 0.3 });
  await expect(page.locator("#drop")).toContainText("your own Claude API key");
});

test("every part and every wire can be broken from the two short lists", async ({ page }) => {
  await open(page);
  await press(page, "Break it").click();
  const [first, second] = [page.getByLabel("Or choose it here"), page.getByLabel("What breaks")];
  const seen = new Set<string>();
  for (const part of await first.locator("option").allTextContents()) {
    await first.selectOption({ label: part });
    const list = await second.locator("option").evaluateAll((all) => all.map((o) => [(o as HTMLOptionElement).value, o.textContent ?? ""]));
    expect(list.length).toBeLessThan(16);
    expect(new Set(list.map(([, text]) => text)).size).toBe(list.length);
    for (const [value] of list) seen.add(value as string);
  }
  expect(seen.size).toBe(faults(parts("motor-starter")).length);
});

test("ask without words, ask about nothing here, and cancel an edit", async ({ page }) => {
  await open(page);
  await press(page, "Ask").click();
  await expect(page.locator("#ask-problem")).toContainText("Type a question first");
  await page.getByLabel("Or ask in your own words").fill("Why is H2 off?");
  await expect(page.locator("#ask-problem")).toBeEmpty();
  await press(page, "Ask").click();
  await expect(page.locator('#loads [aria-pressed="true"]')).toHaveText("H2");
  await page.getByLabel("Or ask in your own words").fill("What is the capital of France?");
  await press(page, "Ask").click();
  await expect(headline(page)).toHaveText("Which part do you mean?");
  await expect(page.locator('#loads [aria-pressed="true"]')).toHaveCount(0);
  await press(page, "Edit").click();
  await tap(page, ...at("motor-starter", "M1", "motor"));
  await expect(page.getByLabel("Label on the drawing")).toHaveValue("M1");
  await press(page, "Cancel").click();
  await expect(page.getByLabel("Label on the drawing")).toHaveCount(0);
});
