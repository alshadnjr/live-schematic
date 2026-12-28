---
name: live-schematic
description: Reads an electrical control drawing (relay logic, motor starter, ladder or wiring schematic) from a picture or PDF page, follows its wires, simulates it, answers why something won't start, and finds the broken part step by step. Use when someone shares an electrical schematic, or troubleshoots a machine with contactors, relays, push buttons, timers or motors.
---

# Live Schematic

You look at the drawing and say where the parts are. The `live-schematic` command follows the wires in the picture, checks the result, simulates the circuit and picks the best next measurement. Never work out the wiring by looking at it yourself. That is the step where models make mistakes. It needs Node 22.18 or newer.

## Steps

1. Get one page as a PNG or JPEG. The longest side should be 1200 to 1800 pixels. For a PDF, use `pdftoppm -r 150 -f 1 -l 1 -png file.pdf page`. Note the exact width and height of the picture.
2. Look at the picture and write `parts.json` with the format below. If it is crowded, look at crops, and add the offset of the crop to every place.
3. Follow the wires:
   `npx -y github:alshadnjr/live-schematic trace page.png parts.json -o drawing.json`
4. Fix what it reports. "K1 has an end with no wire" nearly always means that the box is too large, too small, or beside the symbol. Correct the box in `parts.json` and run `trace` again. Stop after three rounds and tell the person what is still open.
5. Tell the person which parts and labels you were not sure about. Ask them to open `drawing.json` on https://alshadnjr.github.io/live-schematic/ (Your drawing, Choose a file) to compare it with the paper. It stays in the browser. A file from the command shows the parts and wires without the paper behind them.

## Questions

`npx -y github:alshadnjr/live-schematic ask drawing.json "why won't the motor start?" --press S1`

- `--press S1,S2` presses buttons in this order. `--wait 5` lets timers run. `--break K1` breaks a part first.
- Answer with what the command says. Don't add causes that it did not name.

## Finding a fault on a real machine

`npx -y github:alshadnjr/live-schematic find drawing.json --load M1 --symptom no-start`

It prints how to set the machine up, and one question. Ask the person that question, and nothing else. Then run it again with all answers so far, such as `--answers no,yes`. Go on until it names the cause.

Symptoms: `no-start`, `no-hold` (stops when the button is let go), `no-stop`, `always-on` (starts by itself).

If no fault fits the answers, either two things are broken or the drawing was read wrong. Say so.

## Format of parts.json

```json
{
  "name": "Pump starter",
  "parts": [
    { "kind": "supply", "label": "L1", "name": "Line 1", "box": [170, 118, 20, 24], "volts": 230, "phase": 0 },
    { "kind": "button-no", "label": "S1", "name": "Start button", "box": [578, 650, 62, 64] },
    { "kind": "coil", "label": "K1", "name": "Motor contactor", "box": [592, 790, 56, 64], "volts": 230 }
  ]
}
```

- `box` is `[x, y, width, height]` in pixels, from the top left. It holds the whole symbol up to where its wires begin. Leave out the label and the terminal numbers. Each wire must cross the edge of the box.
- `label` is what the drawing prints. A contact has the same label as the coil that moves it.
- `name` is what a mechanic would call it.
- Three-pole parts are three parts with the same label, one for each pole.

| kind | what it is |
| --- | --- |
| `supply` | one place where power enters. `volts` against neutral or 0 V: 230 for each line of a 400 V system, 24 for +24 V, 0 for N and 0 V. `phase` is 0, -120, -240 for L1, L2, L3 |
| `button-no`, `button-nc` | a push button that springs back, open or closed at rest |
| `switch-no`, `switch-nc` | a limit switch, selector, emergency stop or overload trip |
| `contact-no`, `contact-nc` | a contact moved by a relay, contactor or timer |
| `coil` | the coil of a relay or contactor |
| `timer` | the coil of an on-delay timer, with `seconds` |
| `fuse` | a fuse or breaker pole |
| `link` | anything that always lets power through, such as an overload heater |
| `lamp`, `load` | a light, or another thing that uses power |
| `motor` | a motor with three connections |

A control transformer is two supplies: one with its secondary voltage and one with 0.

## What it can't do

Off-delay timers, latching relays, drives, PLC logic, single-phase motors with a start winding, and parts spread over several pages. Say so when the drawing has them, and don't replace them with something else.

## Safety

- Say that a reading can be wrong, and that the drawing may not match the machine.
- Measuring on live equipment is only for people who are trained for it. If the person is not, tell them to get someone who is.
- Before anyone touches or replaces a part: switch off, lock out, and measure that it is dead.
- Never suggest bridging a safety switch, an overload trip or an emergency stop.
