import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './server/schema.ts',
  out: './server/migrations',
  dbCredentials: { url: './data/learning-graph.db' },
})
