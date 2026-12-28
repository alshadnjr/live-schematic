import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import Lenis from "lenis";
import { $, calm } from "./dom.ts";

gsap.registerPlugin(ScrollTrigger, SplitText);

const mouse = matchMedia("(hover: hover) and (pointer: fine)").matches;
let lenis: Lenis | null = null;

export function goTo(id: string) {
  const target = $(id);
  if (lenis) lenis.scrollTo(target, { duration: 1.1, offset: id === "desk" ? -16 : 0 });
  else target.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
}

/** Everything that moves outside the drawings. Each callback gets how far a part of the page has gone, from 0 to 1. */
export async function motion(onHero: (share: number) => void, onStory: (share: number) => void) {
  let last = 0;
  const bar = $("bar");
  const ruler = $("ruler");
  const pointer = ruler.lastElementChild as HTMLElement;
  const scrolled = () => {
    const y = scrollY;
    bar.classList.toggle("solid", y > 40);
    pointer.style.transform = `translateY(${(y / Math.max(1, document.documentElement.scrollHeight - innerHeight)) * ruler.clientHeight}px)`;
    if (Math.abs(y - last) < 6) return;
    // The bar steps aside while reading down, and returns on the way up.
    bar.classList.toggle("away", y > last && y > 300);
    last = y;
  };
  addEventListener("scroll", scrolled, { passive: true });
  scrolled();

  // Lines are measured, so the font has to be there first. A slow font must not hold the page back.
  await Promise.race([document.fonts.load("700 80px 'National Park Variable'"), new Promise((done) => setTimeout(done, 1200))]);
  (document.querySelector(".hero") as HTMLElement).classList.add("ready");

  if (!calm) ScrollTrigger.create({ trigger: ".hero", start: "top top", end: "bottom top", onUpdate: (self) => onHero(self.progress) });
  const steps = gsap.utils.toArray<HTMLElement>(".steps li");
  const story = (share: number) => {
    onStory(share);
    const at = share < 0.24 ? 0 : share < 0.49 ? 1 : share < 0.76 ? 2 : 3;
    steps.forEach((step, i) => step.classList.toggle("here", i === at));
  };
  if (calm) {
    // No pinning. The finished picture stands beside the four steps.
    onStory(1);
    return;
  }
  document.documentElement.classList.add("moves");
  // A slow phone skips pictures. It must not see everything in slow motion.
  gsap.ticker.lagSmoothing(0);
  ScrollTrigger.create({ trigger: ".how", start: "top top", end: "bottom bottom", onUpdate: (self) => story(self.progress) });
  story(0);
  // The paper lifts off the table and turns to face the reader.
  gsap.fromTo(
    ".how-view canvas",
    { rotateX: 46, rotateZ: -7, yPercent: 14, scale: 0.86 },
    { rotateX: 0, rotateZ: 0, yPercent: 0, scale: 1, ease: "none", scrollTrigger: { trigger: ".how", start: "top 85%", end: "top -60%", scrub: 0.4 } },
  );

  if (mouse) {
    lenis = new Lenis({ anchors: true, lerp: 0.12, prevent: (node) => node.id === "scroller" && node.scrollHeight > node.clientHeight + 2 });
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add((time) => lenis?.raf(time * 1000));
    magnets();
  }

  const lines = (target: string, extra: gsap.TweenVars = {}) =>
    SplitText.create(target, {
      type: "lines",
      linesClass: "line",
      mask: "lines",
      autoSplit: true,
      onSplit: (self) => gsap.from(self.lines, { yPercent: 105, duration: 1, ease: "power4.out", stagger: 0.1, ...extra }),
    });
  lines("#title", { delay: 0.15, duration: 1.1 });
  gsap.from(".hero .rise", { y: 24, autoAlpha: 0, duration: 0.8, ease: "power3.out", stagger: 0.1, delay: 0.7 });
  gsap.to(".hero-text", { yPercent: -30, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: true } });
  gsap.to(".hero-note", { autoAlpha: 0, ease: "none", immediateRender: false, scrollTrigger: { trigger: ".hero", start: "top -8%", end: "top -30%", scrub: true } });
  for (const id of ["#bench-title", "#how-title", "#yours-title"]) lines(id, { scrollTrigger: { trigger: id, start: "top 88%", once: true } });

  gsap.from(".desk", { y: 70, duration: 1, ease: "power3.out", scrollTrigger: { trigger: ".desk", start: "top 95%", once: true } });
  // The score is counted, line by line.
  gsap.fromTo("#marks", { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", ease: "none", scrollTrigger: { trigger: "#marks", start: "top 88%", end: "top 35%", scrub: 0.3 } });
  gsap.from(".drop, .agents article", { y: 48, autoAlpha: 0, duration: 0.8, ease: "power3.out", stagger: 0.1, scrollTrigger: { trigger: ".ways", start: "top 84%", once: true } });
  gsap.from("#end-line", { xPercent: 12, ease: "none", scrollTrigger: { trigger: "footer", start: "top bottom", end: "bottom bottom", scrub: 0.3 } });
}

/** The big buttons lean towards the mouse a little, so they are easier to hit. */
function magnets() {
  for (const target of document.querySelectorAll<HTMLElement>("[data-magnetic]")) {
    const x = gsap.quickTo(target, "x", { duration: 0.4, ease: "power3" });
    const y = gsap.quickTo(target, "y", { duration: 0.4, ease: "power3" });
    target.addEventListener("pointermove", (event) => {
      const box = target.getBoundingClientRect();
      x((event.clientX - box.left - box.width / 2) * 0.22);
      y((event.clientY - box.top - box.height / 2) * 0.3);
    });
    target.addEventListener("pointerleave", () => {
      x(0);
      y(0);
    });
  }
}
