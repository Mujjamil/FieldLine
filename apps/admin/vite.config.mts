import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  envDir: "../..",
  plugins: [tailwind()],
  server: { port: 5173, strictPort: true },
});
