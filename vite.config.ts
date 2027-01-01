import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1200,
    license: { fileName: "THIRD-PARTY-LICENSES.md" },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
