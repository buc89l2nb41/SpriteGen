import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { apiPlugin } from "./server/api";

export default defineConfig({
  plugins: [react(), apiPlugin()],
  server: { port: 5174, strictPort: true },
  // Keys live in .env and the page can change them. Vite would restart on every change and wipe what is typed on screen.
  // SpriteGen reads no import.meta.env values, so Vite looks for env files in a folder that does not exist.
  envDir: "vite-env-unused",
});
