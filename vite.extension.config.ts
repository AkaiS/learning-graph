// Builds the Chromium side-panel extension from extension/ into dist-extension/.
// Load dist-extension/ with "Load unpacked" on chrome://extensions.
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const root = path.resolve(import.meta.dirname, 'extension')

// The manifest is copied as is, after checking that it parses.
function manifest(): Plugin {
  return {
    name: 'learning-graph-extension-manifest',
    generateBundle() {
      const source = fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')
      JSON.parse(source)
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source })
    },
  }
}

// page-agent.js is injected again on every request, so its top-level names must not leak.
function pageAgentScope(): Plugin {
  return {
    name: 'learning-graph-page-agent-scope',
    renderChunk(code, chunk) {
      return chunk.name === 'page-agent' ? `(() => {\n${code}\n})();\n` : null
    },
  }
}

export default defineConfig({
  root,
  publicDir: false,
  plugins: [manifest(), pageAgentScope()],
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist-extension'),
    emptyOutDir: true,
    target: 'chrome116',
    modulePreload: false,
    rollupOptions: {
      input: {
        sidepanel: path.join(root, 'sidepanel.html'),
        options: path.join(root, 'options.html'),
        background: path.join(root, 'src/background.ts'),
        // Injected with chrome.scripting as a classic script: it shares no module with the other entries.
        'page-agent': path.join(root, 'src/pageAgentScript.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
})
