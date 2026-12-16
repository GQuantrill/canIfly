import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// Baked in at build time so the UI can show the deployed version.
const APP_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.0.0'

// Dev ports: web 5176, server 3002, clear of nexum (5174 / 3001) and of a
// second nexum web (5175). strictPort: fail rather than drift to another port,
// which would no longer match FRONTEND_URL and the SSO callback.
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [react()],
  server: {
    port: 5176,
    strictPort: true,
    proxy: {
      '/api':  { target: process.env.API_TARGET ?? 'http://localhost:3002', changeOrigin: true },
      '/auth': { target: process.env.API_TARGET ?? 'http://localhost:3002', changeOrigin: true },
    },
  },
})
