import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { frameAncestorsPolicy, parseExtensionOrigins } from './shared/embedBridge.ts'

// LG_EXTENSION_IDS names the side-panel extensions allowed to frame Learning Graph. When set,
// the server sends frame-ancestors for them, and the app accepts messages only from them.
const extensionOrigins = parseExtensionOrigins(process.env.LG_EXTENSION_IDS)
const headers: Record<string, string> =
  extensionOrigins.length > 0 ? { 'Content-Security-Policy': frameAncestorsPolicy(extensionOrigins) } : {}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  define: {
    'import.meta.env.VITE_LG_EXTENSION_ORIGINS': JSON.stringify(extensionOrigins.join(',')),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    allowedHosts: ['.ts.net'],
    headers,
    // Keep the browser's Host: server/requestGuard.ts allows a write when Origin matches Host.
    // The string shorthand would set changeOrigin and rewrite Host to the API's address.
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 3001}`, changeOrigin: false } },
  },
  preview: { headers },
})
