import type { Kind, Part } from "./circuit.ts";
import { dice, Sheet, type Wear } from "./sheet.ts";

/** The three example drawings, and the random ones that the wire follower is tested with. */
const NEUTRAL = { volts: 0 };
const phases = [0, -120, -240];

function frame(s: Sheet, title: string, number: string) {
  const [w, h] = [s.width, s.height];
  s.rect(24, 24, w - 48, h - 48, 2);
  s.rect(48, 48, w - 96, h - 96, 3);
  for (let i = 0; i < 8; i++) {
    const x = 48 + ((w - 96) / 8) * i;
    if (i)
      for (const y of [24, h - 48])
        s.line(
          [
            [x, y],
            [x, y + 24],
          ],
          2,
        );
    s.text(String(i + 1), x + (w - 96) / 16 - 4, 30, 13, 1.6);
  }
  const x = w - 48 - 430;
  const y = h - 48 - 84;
  s.line(
    [
      [w - 48, y],
      [x, y],
      [x, h - 48],
    ],
    2,
  );
  s.line(
    [
      [x, y + 42],
      [w - 48, y + 42],
    ],
    2,
  );
  s.line(
    [
      [w - 180, y],
      [w - 180, h - 48],
    ],
    2,
  );
  s.text(title, x + 14, y + 13, 15.5);
  s.text("CONTROL AND POWER", x + 14, y + 56, 13, 1.6);
  s.text("SHEET", w - 168, y + 14, 13, 1.6);
  s.text(number, w - 168, y + 54, 17);
}

/** Three lines from the supply down to a motor. Returns the y where the control line can start. */
function supplies(s: Sheet, xs: number[], y: number, bottom: number) {
  xs.forEach((x, i) => {
    s.part("supply", `L${i + 1}`, `Line ${i + 1}`, x, y, { volts: 230, phase: phases[i] as number });
    s.text(`L${i + 1}`, x - 40, y - 34, 20);
    s.wire([x, y], [x, bottom]);
  });
}

export function motorStarter(): Sheet {
  const s = new Sheet(1600, 1130);
  frame(s, "MOTOR STARTER", "1 / 3");
  const xs = [190, 250, 310];
  supplies(s, xs, 130, 190);
  xs.forEach((x, i) => {
    s.part("fuse", "F1", "Main fuse", x, 190);
    s.wire([x, 254], [x, 400]);
    s.part("contact-no", "K1", "Main contact", x, 400);
    s.wire([x, 464], [x, 560]);
    s.part("link", "F2", "Overload heater", x, 560);
    s.wire([x, 624], [x, 760]);
    if (i)
      s.line(
        [
          [x - 60 - 9 + 0, 431],
          [x - 9, 431],
        ],
        2,
      );
  });
  s.text("F1", 340, 212);
  s.text("K1", 340, 422);
  s.text("F2", 344, 582);
  s.part("motor", "M1", "Pump motor", 250, 760, { volts: 230 });
  s.text("M1", 326, 826, 24);

  // The control line starts on L1, behind the main fuse, and crosses L2 and L3.
  s.wire([190, 310], [620, 310]);
  s.dot(190, 310);
  s.wire([620, 310], [620, 330]);
  s.column(620, 330, 620, [330, "fuse", "F3", "Control fuse"], [420, "switch-nc", "F2", "Overload trip"], [520, "button-nc", "S0", "Stop button"]);
  s.column(620, 620, 860, [650, "button-no", "S1", "Start button"], [790, "coil", "K1", "Motor contactor", { volts: 230 }]);
  s.wire([620, 620], [760, 620], [760, 650]);
  s.dot(620, 620);
  s.part("contact-no", "K1", "Holding contact", 760, 650);
  s.text("K1", 790, 672);
  s.wire([760, 714], [760, 744], [620, 744]);
  s.dot(620, 744);
  // Lamps.
  s.wire([620, 402], [1120, 402]);
  s.dot(620, 402);
  s.wire([940, 402], [940, 520]);
  s.dot(940, 402);
  s.column(940, 520, 920, [520, "contact-no", "K1", "Lamp contact"], [790, "lamp", "H1", "Running lamp", { volts: 230 }]);
  s.wire([1120, 402], [1120, 520]);
  s.column(1120, 520, 920, [520, "contact-nc", "K1", "Lamp contact"], [790, "lamp", "H2", "Stopped lamp", { volts: 230 }]);
  s.wire([620, 854], [620, 920], [1120, 920]);
  s.dot(940, 920);
  s.wire([620, 920], [480, 920]);
  s.dot(620, 920);
  s.part("supply", "N", "Neutral", 480, 920, NEUTRAL);
  s.text("N", 440, 890);
  return s;
}

export function forwardReverse(): Sheet {
  const s = new Sheet(1600, 1130);
  frame(s, "GATE, OPEN AND CLOSE", "2 / 3");
  const xs = [170, 230, 290];
  supplies(s, xs, 130, 190);
  xs.forEach((x) => {
    s.part("fuse", "F1", "Main fuse", x, 190);
    s.wire([x, 254], [x, 420]);
    s.part("contact-no", "K1", "Opening contactor", x, 420);
    s.wire([x, 484], [x, 700]);
    s.part("link", "F2", "Overload heater", x, 700);
    s.wire([x, 764], [x, 830]);
  });
  s.text("F1", 320, 212);
  s.text("K1", 316, 442);
  s.text("F2", 320, 722);
  s.part("motor", "M1", "Gate motor", 230, 830, { volts: 230 });
  s.text("M1", 306, 896, 24);
  // The second contactor swaps line 1 and line 3, so the motor turns the other way.
  [390, 450, 510].forEach((x, i) => {
    const from = xs[i] as number;
    const back = xs[2 - i] as number;
    const [top, bottom] = [310 + i * 30, 540 + i * 40];
    s.wire([from, top], [x, top], [x, 420]);
    s.dot(from, top);
    s.part("contact-no", "K2", "Closing contactor", x, 420);
    s.wire([x, 484], [x, bottom], [back, bottom]);
    s.dot(back, bottom);
  });
  s.text("K2", 536, 442);

  // Control: from L1 through fuse F3.
  s.wire([170, 280], [760, 280], [760, 300]);
  s.dot(170, 280);
  s.column(760, 300, 540, [300, "fuse", "F3", "Control fuse"], [380, "switch-nc", "F2", "Overload trip"], [460, "button-nc", "S0", "Stop button"]);
  s.wire([760, 540], [1310, 540]);
  s.dot(760, 540);
  const side = (x: number, button: string, name: string, own: string, ownName: string, other: string, limit: string, limitName: string) => {
    s.column(x, 540, 950, [566, "button-no", button, name], [680, "contact-nc", other, "Lock"], [770, "switch-nc", limit, limitName], [860, "coil", own, ownName, { volts: 230 }]);
    s.wire([x + 130, 540], [x + 130, 566]);
    s.part("contact-no", own, "Holding contact", x + 130, 566);
    s.text(own, x + 160, 588);
    s.wire([x + 130, 630], [x + 130, 655], [x, 655]);
    s.dot(x, 655);
  };
  side(760, "S1", "Open button", "K1", "Opening contactor", "K2", "B1", "Fully open switch");
  s.dot(890, 540);
  side(1180, "S2", "Close button", "K2", "Closing contactor", "K1", "B2", "Fully closed switch");
  s.dot(1180, 540);
  s.wire([600, 950], [1180, 950]);
  s.dot(760, 950);
  s.part("supply", "N", "Neutral", 600, 950, NEUTRAL);
  s.text("N", 560, 920);
  return s;
}

export function conveyor(): Sheet {
  const s = new Sheet(1600, 1130);
  frame(s, "CONVEYOR WITH HORN", "3 / 3");
  const xs = [190, 250, 310];
  supplies(s, xs, 130, 190);
  xs.forEach((x) => {
    s.part("fuse", "F1", "Main fuse", x, 190);
    s.wire([x, 254], [x, 400]);
    s.part("contact-no", "K2", "Main contact", x, 400);
    s.wire([x, 464], [x, 760]);
  });
  s.text("F1", 340, 212);
  s.text("K2", 340, 422);
  s.part("motor", "M1", "Conveyor motor", 250, 760, { volts: 230 });
  s.text("M1", 326, 826, 24);

  // 24 V control, between two rails.
  s.part("supply", "+24V", "Control supply", 480, 180, { volts: 24 });
  s.text("+24V", 420, 140);
  s.part("supply", "0V", "Control return", 480, 920, NEUTRAL);
  s.text("0V", 440, 884);
  s.wire([480, 180], [600, 180]);
  s.column(600, 180, 470, [210, "fuse", "F3", "Control fuse"], [300, "switch-nc", "S9", "Emergency stop"], [390, "button-nc", "S0", "Stop button"]);
  s.column(600, 470, 920, [500, "button-no", "S1", "Start button"], [780, "coil", "K1", "Run relay", { volts: 24 }]);
  s.wire([600, 470], [730, 470], [730, 500]);
  s.dot(600, 470);
  s.part("contact-no", "K1", "Holding contact", 730, 500);
  s.text("K1", 760, 522);
  s.wire([730, 564], [730, 600], [600, 600]);
  s.dot(600, 600);
  s.wire([600, 282], [1330, 282]);
  s.dot(600, 282);
  s.column(900, 282, 920, [500, "contact-no", "K1", "Timer contact"], [780, "timer", "T1", "Start delay", { volts: 24, seconds: 3 }]);
  s.dot(900, 282);
  s.column(1060, 282, 920, [400, "contact-no", "K1", "Horn contact"], [560, "contact-nc", "T1", "Horn contact"], [780, "load", "H1", "Warning horn", { volts: 24 }]);
  s.dot(1060, 282);
  s.column(1220, 282, 920, [560, "contact-no", "T1", "Delay contact"], [780, "coil", "K2", "Conveyor contactor", { volts: 24 }]);
  s.dot(1220, 282);
  s.column(1330, 282, 920, [560, "contact-no", "K2", "Lamp contact"], [780, "lamp", "H2", "Running lamp", { volts: 24 }]);
  s.wire([480, 920], [1330, 920]);
  for (const x of [600, 900, 1060, 1220]) s.dot(x, 920);
  return s;
}

export const EXAMPLES = [
  { id: "motor-starter", name: "Motor starter", draw: motorStarter, wear: { seed: 7, tilt: 0.25, noise: 0.5, fade: 0.25, gaps: 0.04, blur: 0.3 } },
  { id: "gate", name: "Gate, open and close", draw: forwardReverse, wear: { seed: 21, tilt: -0.3, noise: 0.6, fade: 0.25, gaps: 0.03, blur: 0.35 } },
  { id: "conveyor", name: "Conveyor with horn", draw: conveyor, wear: { seed: 33, tilt: 0.2, noise: 0.4, fade: 0.2, gaps: 0.04, blur: 0.3 } },
] satisfies { id: string; name: string; draw: () => Sheet; wear: Wear }[];

/** A random control drawing, with crossings, junctions, parallel contacts and letters. */
export function randomDrawing(seed: number): Sheet {
  const roll = dice(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(roll() * items.length)] as T;
  const s = new Sheet(1500, 1060);
  s.pen = pick([2, 3, 3, 4]);
  // Some offices draw dots only where wires cross and join, not at every branch.
  const everyDot = roll() < 0.6;
  const branch = (x: number, y: number) => everyDot && s.dot(x, y);
  const middle: Kind[] = ["button-no", "button-nc", "switch-no", "switch-nc", "contact-no", "contact-nc", "fuse", "link"];
  const end: Kind[] = ["coil", "lamp", "load", "timer"];
  const [top, bottom] = [110, 960];
  s.part("supply", "L", "Line", 100, top, { volts: 230 });
  s.part("supply", "N", "Neutral", 100, bottom, NEUTRAL);
  const columns = 3 + Math.floor(roll() * 4);
  const step = 1240 / columns;
  const at = Array.from({ length: columns }, (_, i) => Math.round(210 + i * step));
  s.wire([100, top], [at.at(-1) as number, top]);
  s.wire([100, bottom], [at.at(-1) as number, bottom]);
  // Sideways wires use the free height between the rows of parts.
  const rows = [150, 300, 450, 600];
  const lanes = rows.slice(1).flatMap((y, i) => [
    { y: y - 60, row: i },
    { y: y - 26, row: i },
  ]);
  at.forEach((x, i) => {
    if (i < columns - 1) {
      branch(x, top);
      branch(x, bottom);
    }
    const items: [number, Kind, string, string][] = rows.filter(() => roll() < 0.75).map((y) => [y, pick(middle), `${pick(["S", "K", "F", "B"])}${1 + Math.floor(roll() * 9)}`, "Part"]);
    items.push([800, pick(end), `${pick(["K", "H", "Y"])}${1 + Math.floor(roll() * 9)}`, "Load"]);
    s.column(x, top, bottom, ...items);
    const beside = items.find(([y]) => y < 700 && roll() < 0.4);
    if (beside && step > 190) {
      const [y] = beside;
      const dx = x + 100;
      s.wire([x, y - 14], [dx, y - 14], [dx, y]);
      s.part("contact-no", "K1", "Holding contact", dx, y);
      s.wire([dx, y + 64], [dx, y + 78], [x, y + 78]);
      branch(x, y - 14);
      branch(x, y + 78);
    }
  });
  for (const { y } of lanes) {
    if (roll() > 0.4 || columns < 3) continue;
    const from = Math.floor(roll() * (columns - 2));
    const to = Math.min(columns - 1, from + 2 + Math.floor(roll() * 2));
    s.wire([at[from] as number, y], [at[to] as number, y]);
    branch(at[from] as number, y);
    branch(at[to] as number, y);
    // Now and then it also joins a wire that it crosses. That always gets a dot.
    for (let k = from + 1; k < to; k++)
      if (roll() < 0.25) {
        s.dot(at[k] as number, y);
        s.wire([at[k] as number, y - 8], [at[k] as number, y]);
      }
  }
  return s;
}

export const randomWear = (seed: number): Wear => {
  const roll = dice(seed ^ 0x5bd1e995);
  return { seed, tilt: (roll() - 0.5) * 3, noise: roll(), fade: roll() * 0.5, gaps: roll() * 0.08, blur: roll() * 0.9 };
};

/** Someone who boxes a part by hand, or an AI, is a few pixels off. */
export function sloppy(part: Part, roll: () => number, most: number): Part {
  const off = () => Math.round((roll() * 2 - 1) * most);
  const [x, y, w, h] = part.box;
  return { ...part, box: [x + off(), y + off(), w + off(), h + off()] };
}
