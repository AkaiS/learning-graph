import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
// oxlint-disable-next-line import/no-namespace -- drizzle's relational query API takes the whole schema module as one object
import * as schema from './schema.ts'

const root = path.resolve(import.meta.dirname, '..')
const dbPath = process.env.LG_DB_PATH ?? path.join(root, 'data', 'learning-graph.db')
fs.mkdirSync(path.dirname(dbPath), { recursive: true })

const sqlite = new Database(dbPath)
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('foreign_keys = ON')

export const db = drizzle(sqlite, { schema })
migrate(db, { migrationsFolder: path.join(root, 'server', 'migrations') })
