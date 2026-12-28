export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", attributes: Record<string, string> = {}) => {
  const element = document.createElement(tag);
  element.textContent = text;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
};
export const button = (text: string, press: () => void, attributes: Record<string, string> = {}) => {
  const element = make("button", text, { type: "button", ...attributes });
  element.addEventListener("click", press);
  return element;
};

let timer = 0;
export function toast(text: string) {
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(timer);
  timer = window.setTimeout(() => $("toast").classList.remove("on"), 3200);
}

export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const phone = matchMedia("(max-width: 860px)");

type Tint = { paper: string; ink: string; live: string; mark: string };
const tints = new Map<string, Tint>();
/** The colours of the page, for everything that is drawn by hand. Asking the browser for them is slow, so it is done once. */
export const tint = (): Tint => {
  const name = document.documentElement.dataset.print ?? "";
  const known = tints.get(name);
  if (known) return known;
  const css = getComputedStyle(document.documentElement);
  const get = (key: string) => css.getPropertyValue(key).trim();
  const fresh = { paper: get("--sheet"), ink: get("--ink"), live: get("--live"), mark: get("--mark") };
  tints.set(name, fresh);
  return fresh;
};

/** Waits for the next picture, because changing sizes inside the observer itself is an error in Safari. */
export const onSize = (element: Element, then: () => void) => new ResizeObserver(() => requestAnimationFrame(then)).observe(element);
