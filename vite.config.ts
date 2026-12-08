import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import { cloudflare } from "@cloudflare/vite-plugin";

// https://vite.dev/config/
export default defineConfig({
  // No debugger port: we don't attach DevTools to the Worker, so it would just be one more open port.
  plugins: [react(), cloudflare({ inspectorPort: false })],
})
