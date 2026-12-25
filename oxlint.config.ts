import cloudflare from '@cloudflare/oxlint-config'
import { defineConfig } from 'oxlint'

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, 'dist/**', 'dist-extension/**', '.agents/**', '.claude/**'],
  rules: {
    'react/rules-of-hooks': 'error',
    'react/only-export-components': ['warn', { allowConstantExport: true }],
  },
  overrides: [
    {
      files: ['evals/**', 'scripts/**', 'server/prerequisiteReport.ts'],
      rules: { 'no-console': 'off' },
    },
    {
      files: ['server/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'drizzle-orm',
                importNames: ['like', 'ilike', 'notLike', 'notIlike'],
                message: 'SQLite LIKE treats % and _ in user input as wildcards. Use sqlLike() from server/sqlLike.ts.',
              },
            ],
          },
        ],
        'no-restricted-properties': [
          'error',
          {
            property: 'pipe',
            message: '.pipe() leaves the source open when the destination errors. Use pipeline() and addAbortSignal() from node:stream.',
          },
        ],
      },
    },
  ],
})
