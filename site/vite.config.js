import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // works on a project page, a custom domain or a local folder
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1200 }, // Mermaid is large and loads only on guide pages
});
