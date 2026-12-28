import conveyor from "../../examples/conveyor.json";
import conveyorPicture from "../../examples/conveyor.webp?url";
import gate from "../../examples/gate.json";
import gatePicture from "../../examples/gate.webp?url";
import starter from "../../examples/motor-starter.json";
import starterPicture from "../../examples/motor-starter.webp?url";
import { type Circuit, mistakes } from "../../src/circuit.ts";
import { fill, LONGEST, PROMPT, SCHEMA } from "../../src/read.ts";
import { trace } from "../../src/trace.ts";
import type { Drawing } from "./bench.ts";

export const EXAMPLES = [
  { id: "motor-starter", circuit: starter as unknown as Circuit, url: starterPicture },
  { id: "gate", circuit: gate as unknown as Circuit, url: gatePicture },
  { id: "conveyor", circuit: conveyor as unknown as Circuit, url: conveyorPicture },
];

/** Something that the person can fix, in words. */
export class Problem extends Error {}

const canvas = (width: number, height: number) => Object.assign(document.createElement("canvas"), { width, height });

export async function picture(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Problem("This picture can't be opened. Save it as PNG or JPEG and try again.");
  }
  return image;
}

/** Puts a picture on white paper, makes it smaller when needed, and keeps only the grey. */
export function drawing(source: CanvasImageSource, width: number, height: number, circuit?: Circuit): Drawing {
  const share = circuit ? 1 : Math.min(1, LONGEST / Math.max(width, height));
  const [w, h] = circuit ? [circuit.width, circuit.height] : [Math.round(width * share), Math.round(height * share)];
  if (Math.min(w, h) < 100) throw new Problem("This picture is too small to read. It needs at least 100 pixels on each side.");
  const paper = canvas(w, h);
  const g = paper.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, w, h);
  const image = g.getImageData(0, 0, w, h);
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) {
    const [r, gr, b] = [image.data[i * 4] as number, image.data[i * 4 + 1] as number, image.data[i * 4 + 2] as number];
    data[i] = Math.round(r * 0.299 + gr * 0.587 + b * 0.114);
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = data[i] as number;
  }
  g.putImageData(image, 0, 0);
  return { circuit: circuit ?? { name: "My drawing", width: w, height: h, parts: [], wires: [] }, gray: { width: w, height: h, data }, picture: paper, own: true };
}

export async function example(id: string): Promise<Drawing> {
  const { circuit, url } = EXAMPLES.find((e) => e.id === id) ?? (EXAMPLES[0] as (typeof EXAMPLES)[number]);
  const image = await picture(url);
  return { ...drawing(image, circuit.width, circuit.height, structuredClone(circuit)), own: false };
}

export type Pages = { count: number; page: (n: number) => Promise<Drawing> };

/** Opens a picture, a PDF, or a saved Live Schematic file. */
export async function openFile(file: File): Promise<Drawing | Pages> {
  if (file.size > 40_000_000) throw new Problem("This file is larger than 40 MB. Save only the page that you need.");
  if (/\.json$/i.test(file.name) || file.type === "application/json") return saved(await file.text());
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") return pdf(await file.arrayBuffer());
  if (!file.type.startsWith("image/")) throw new Problem("Use a PDF, a picture (PNG, JPEG or WebP), or a file that you saved here.");
  const url = URL.createObjectURL(file);
  try {
    const image = await picture(url);
    return drawing(image, image.naturalWidth || LONGEST, image.naturalHeight || LONGEST);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function saved(text: string): Promise<Drawing> {
  let input: (Circuit & { picture?: unknown }) | null = null;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Problem("This file is damaged. It is not valid JSON.");
  }
  const wrong = mistakes(input);
  if (wrong.length || !input) throw new Problem(wrong.slice(0, 4).join(" "));
  const { picture: data, name, width, height, parts, wires } = input;
  if (width * height > 25_000_000) throw new Problem("This drawing is too large.");
  const circuit = { name, width, height, parts, wires };
  if (typeof data === "string" && /^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/.test(data)) return drawing(await picture(data), width, height, circuit);
  // A file from the command has no picture. The parts and wires still work on empty paper.
  return drawing(canvas(1, 1), width, height, circuit);
}

export function save({ circuit, picture }: Drawing) {
  const text = JSON.stringify({ ...circuit, picture: picture.toDataURL("image/jpeg", 0.8) });
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = Object.assign(document.createElement("a"), {
    href: url,
    download: `${
      circuit.name
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-|-$/g, "") || "drawing"
    }.json`,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function pdf(data: ArrayBuffer): Promise<Pages> {
  const [lib, { default: worker }] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = worker;
  const base = new URL("./pdf/", document.baseURI).href;
  const doc = await lib.getDocument({ data, wasmUrl: base, standardFontDataUrl: base }).promise.catch((e: Error) => {
    throw new Problem(e.name === "PasswordException" ? "This PDF has a password. Save a copy without it first." : "This PDF can't be opened. It may be damaged.");
  });
  return {
    count: doc.numPages,
    page: async (n) => {
      const page = await doc.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: LONGEST / Math.max(size.width, size.height) });
      const paper = canvas(Math.round(viewport.width), Math.round(viewport.height));
      await page.render({ canvas: paper, viewport }).promise;
      return drawing(paper, paper.width, paper.height);
    },
  };
}

/** Claude says where the parts are. The wires are followed here, without AI. The key goes only to Anthropic. */
export async function readWithClaude(target: Drawing, key: string): Promise<void> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const { width, height } = target.circuit;
  const image = target.picture.toDataURL("image/jpeg", 0.92).split(",")[1] as string;
  let answer: { name?: string; parts?: unknown };
  try {
    const message = await client.beta.messages
      .stream({
        model: "claude-opus-5-6",
        max_tokens: 32_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
        system: PROMPT,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
              { type: "text", text: `The picture is ${width} pixels wide and ${height} pixels high. List its parts.` },
            ],
          },
        ],
      })
      .finalMessage();
    if (message.stop_reason === "max_tokens") throw new Problem("This drawing has too many parts for one reading. Cut it into smaller pieces.");
    if (message.stop_reason !== "end_turn") throw new Problem("Claude did not finish reading this drawing. Try again, or mark the parts yourself.");
    answer = JSON.parse(message.content.map((block) => (block.type === "text" ? block.text : "")).join(""));
  } catch (error) {
    if (error instanceof Problem) throw error;
    if (error instanceof Anthropic.AuthenticationError) throw new Problem("Anthropic did not accept this key. Check it and try again.");
    if (error instanceof Anthropic.RateLimitError) throw new Problem("Your account has reached its limit for now. Wait a minute and try again.");
    if (error instanceof Anthropic.APIConnectionError) throw new Problem("No connection to Anthropic. Check your internet and try again.");
    if (error instanceof Anthropic.APIError) throw new Problem(`Anthropic answered with an error (${error.status ?? "unknown"}). Try again later.`);
    throw new Problem("Claude's answer could not be read. Try again, or mark the parts yourself.");
  }
  const parts = fill(answer.parts, width, height);
  if (!parts.length) throw new Problem("Claude found no electrical parts on this picture. Is it the right page?");
  Object.assign(target.circuit, { name: String(answer.name || "My drawing").slice(0, 80), ...trace(target.gray, parts) });
}
