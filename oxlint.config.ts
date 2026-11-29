import cloudflare from '@cloudflare/oxlint-config'
import { defineConfig } from 'oxlint'

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, 'dist/**', '.agents/**', '.claude/**'],
  rules: {
    'react/rules-of-hooks': 'error',
    'react/only-export-components': ['warn', { allowConstantExport: true }],
  },
  overrides: [
    {
      // Command-line scripts print their results to the terminal.
      files: ['evals/**', 'server/prerequisiteReport.ts'],
      rules: { 'no-console': 'off' },
    },
  ],
})
