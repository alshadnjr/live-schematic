<div align="center">

# Live Schematic

**Switch an old electrical drawing on. Press its buttons, see where the power goes, and find the broken part.**

[![CI](https://github.com/alshadnjr/live-schematic/actions/workflows/ci.yml/badge.svg)](https://github.com/alshadnjr/live-schematic/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-2a2178)](LICENSE)
[![Node 22.18+](https://img.shields.io/badge/node-22.18%2B-ff4f1c)](package.json)

[**Try it in your browser**](https://alshadnjr.github.io/live-schematic/) · [Use your own drawing](#your-own-drawing) · [For coding agents](#for-claude-code-codex-and-other-agents) · [The score](#the-score)

<a href="https://alshadnjr.github.io/live-schematic/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/demo-blue.webp" />
    <img src="docs/demo-white.webp" width="900" alt="An electrical drawing rolls open and its parts stand up in 3D. The Start button is pressed, current runs along the wires, and the motor turns." />
  </picture>
</a>

</div>

A machine stops. The person who built it left years ago, and all that is left is a scanned drawing. Someone now has to follow thin lines with a finger to work out why the motor won't start.

Live Schematic reads that drawing and makes it work, on the same paper:

- **Press its buttons.** Contacts close, relays hold, timers count, motors turn, and a short circuit blows its fuse. You see where there is voltage and where current flows.
- **Ask why.** _"Why won't the motor start?"_ gives you the chain: the motor waits for contactor K2, which waits for timer T1, which waits for the start button.
- **Find the fault.** Tell it what the machine does wrong. It asks for the one check that rules out the most causes, again and again, until one is left. That takes about five checks.
- **Break things safely.** Cut a wire or weld a contact on the drawing, and see what would happen. Good for training.

It runs in your browser. There is no account, and your drawing stays on your computer unless you choose to let Claude read it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/find-blue.webp" />
  <img src="docs/find-white.webp" alt="Finding a fault on a conveyor drawing. The possible causes are marked, and the panel asks for the next check." />
</picture>

## Your own drawing

Open the [website](https://alshadnjr.github.io/live-schematic/#yours) and choose a PDF, a scan or a photo. Then someone has to say where the symbols are:

- **Claude does it**, with your own API key. The picture and the key go straight from your browser to Anthropic. The key is gone when you close the tab. This uses `claude-opus-5-6`, which needs 30-day data retention on your Anthropic account.
- **Or you do it**, by drawing a box around each symbol. No key, no cost.

The wires are always followed by ordinary code, never by AI. **Edit** shows everything that was read on top of the drawing, and lists what looks wrong. Correct it there, then save it as a file to open again later.

## For Claude Code, Codex and other agents

```sh
npx skills add alshadnjr/live-schematic
```

Then give your agent a drawing and ask: _"The pump won't start. Here is the schematic. What do I check first?"_ The agent finds the symbols. The command does the wiring, the simulation and the fault finding, so the agent can't make those up.

## On the command line

You need Node 22.18 or newer.

```sh
npx github:alshadnjr/live-schematic trace page.png parts.json -o drawing.json
npx github:alshadnjr/live-schematic check drawing.json
npx github:alshadnjr/live-schematic ask drawing.json "why won't the motor start?" --press S1
npx github:alshadnjr/live-schematic find drawing.json --load M1 --symptom no-start --answers yes,no
```

`parts.json` is a list of symbols with a kind, a label and a box in pixels. The [skill](skills/live-schematic/SKILL.md) explains it, and [`examples/`](examples) has three complete drawings.

## How it works

1. **Parts.** Claude or you mark each symbol: a coil, a contact, a button. A contact with the label K1 belongs to the coil K1.
2. **Wires.** The code separates ink from paper, erases the symbols, thins the lines to one pixel and walks along them. Lines that cross with a dot are joined. Lines that cross without one are not. Small gaps in the ink are bridged. See [`src/trace.ts`](src/trace.ts).
3. **Power.** Every step of 0.05 seconds, it solves the voltages of the whole circuit, with all three phases. Then relays move, and it solves again. See [`src/sim.ts`](src/sim.ts).
4. **Faults.** It simulates every single thing that can break and keeps those that look like your problem. The next check is the one that splits them best. See [`src/find.ts`](src/find.ts).

## The score

**Following wires.** 500 random drawings, aged like old scans: specks, faded ink, gaps in the lines, blur, and a tilt of up to 1.5 degrees. The boxes around the parts are up to 3 pixels off.

|                                      |                            |
| ------------------------------------ | -------------------------- |
| Drawings with every connection right | **476 of 500** (95.2%)     |
| Connections right                    | **6,231 of 6,270** (99.4%) |

**Finding faults.** Every single fault that stops the motor is hidden in each example, one at a time.

| Drawing              | Faults hidden | Found | Checks needed        |
| -------------------- | ------------- | ----- | -------------------- |
| Motor starter        | 47            | 47    | 5.0 on average, at most 6 |
| Gate, open and close | 61            | 61    | 5.2 on average, at most 7 |
| Conveyor with horn   | 60            | 60    | 5.3 on average, at most 7 |

Please read this with care:

- **The drawings are made by a program.** Real paper has stains, handwriting and stranger symbols, and will be harder. This has not been measured on real scans yet.
- **How well Claude finds the symbols has not been measured.** The score starts after that step. Always compare the reading with your drawing.
- The 500 drawings use random seeds that were not looked at while the code was being tuned.
- The fault finder is tested in the same simulator that it thinks with, and with one fault at a time. A real machine can have two.

`npm run score` runs both tests again. The checks fail if the published numbers are no longer true.

## What it can't do yet

Off-delay timers, latching relays, variable speed drives, PLC programs, single-phase motors with a start winding, and circuits that go on over several pages. The voltages tell you whether something switches. They are not for sizing cables or fuses.

**Safety.** This is a tool to understand drawings. A reading can be wrong, and a machine may have been changed since it was drawn. Never work on live equipment unless you are trained for it, and always measure before you touch.

## Working on the code

```sh
git clone https://github.com/alshadnjr/live-schematic
cd live-schematic && npm install
npm run dev           # the website, with live reload
npm run check         # types and lint
npm test              # circuit, fault finder, wire follower, command
npm run test:browser  # every button, five browsers and phones (run "npm run build" first)
npm run examples      # draw the example sheets again
npm run score         # record the score again after changing the engine
```

| Where                     | What                                                     |
| ------------------------- | -------------------------------------------------------- |
| `src/circuit.ts`          | the file format, its rules, and what is joined to what   |
| `src/trace.ts`            | follows the wires in a picture                           |
| `src/sim.ts`              | voltages, currents, relays, timers and fuses             |
| `src/why.ts`              | answers in plain sentences                               |
| `src/find.ts`             | finds a fault with as few checks as possible             |
| `src/read.ts`             | what Claude is asked, and how its answer is checked      |
| `src/sheet.ts`, `src/drawings.ts` | draws the example and test sheets                |
| `site/`                   | the website                                              |

Only one package is needed at run time, [sharp](https://sharp.pixelplumbing.com), to open pictures on the command line. The website uses [three.js](https://threejs.org), [GSAP](https://gsap.com), [Lenis](https://lenis.darkroom.engineering), [PDF.js](https://mozilla.github.io/pdf.js/) and the [National Park](https://nationalparktypeface.com) typeface. It has no trackers and loads nothing from other sites.

A drawing that is read wrong is the most useful bug report. If you may share it, [open an issue](https://github.com/alshadnjr/live-schematic/issues) with the picture.

## Licence

[MIT](LICENSE)
