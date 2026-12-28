import { readdirSync, readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/** Scanned PDFs need small decoders, and some need fonts. They are only loaded when someone opens such a file. */
const pdfFiles: Plugin = {
  name: "pdf-files",
  generateBundle() {
    const root = new URL("../node_modules/pdfjs-dist/", import.meta.url);
    for (const folder of ["wasm/", "standard_fonts/"])
      for (const file of readdirSync(new URL(folder, root)))
        if (!/quickjs|nowasm/i.test(file)) this.emitFile({ type: "asset", fileName: `pdf/${file}`, source: readFileSync(new URL(folder + file, root)) });
  },
};

export default defineConfig({
  base: "./",
  plugins: [pdfFiles],
  build: { outDir: "../dist/site", emptyOutDir: true, target: "es2023", chunkSizeWarningLimit: 900 },
  preview: { port: 4173, strictPort: true },
});
