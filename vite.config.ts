import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

export default defineConfig({
  plugins: [viteStaticCopy({
    targets: ["cmaps", "standard_fonts", "wasm", "iccs"].map((directory) => ({
      src: `node_modules/pdfjs-dist/${directory}`,
      dest: "pdf",
    })),
  })],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
