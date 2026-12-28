// Runs before the page is drawn, so a saved choice never flashes.
let print = null;
try {
  print = localStorage.getItem("print");
} catch {
  // Storage can be switched off. The computer's own setting is used then.
}
if (print !== "white" && print !== "blue") print = matchMedia("(prefers-color-scheme: dark)").matches ? "blue" : "white";
document.documentElement.dataset.print = print;
document.documentElement.classList.add("js");
