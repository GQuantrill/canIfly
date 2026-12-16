import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// Baked in at build time so the UI can show the deployed version.
const APP_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.0.0'

// Dev ports sit one above nexum's (5174 / 3001) so both can run side by side.
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [react()],
  server: {
    port: 5175,
    proxy: {
      '/api':  { target: process.env.API_TARGET ?? 'http://localhost:3002', changeOrigin: true },
      '/auth': { target: process.env.API_TARGET ?? 'http://localhost:3002', changeOrigin: true },
    },
  },
})
