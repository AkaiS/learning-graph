import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
// oxlint-disable-next-line import/no-namespace -- drizzle's relational query API takes the whole schema module as one object
import * as schema from './schema.ts'
import { replayCard } from './mastery.ts'

const root = path.resolve(import.meta.dirname, '..')
export const dbPath = process.env.LG_DB_PATH ?? path.join(root, 'data', 'learning-graph.db')
fs.mkdirSync(path.dirname(dbPath), { recursive: true })

const sqlite = new Database(dbPath)
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('foreign_keys = ON')

export const db = drizzle(sqlite, { schema })
migrate(db, { migrationsFolder: path.join(root, 'server', 'migrations') })

backfillFsrsCardsFromMigration0018()

function backfillFsrsCardsFromMigration0018() {
  const { challenges, mastery } = schema
  for (const row of db.select().from(mastery).where(eq(mastery.reps, 0)).all()) {
    const history = db
      .select({ passed: challenges.passed, answeredAt: challenges.answeredAt })
      .from(challenges)
      .where(and(eq(challenges.targetKind, row.targetKind), eq(challenges.targetId, row.targetId)))
      .all()
      .flatMap((c) => (c.answeredAt ? [{ passed: !!c.passed, at: new Date(c.answeredAt) }] : []))
    const card = replayCard(row.targetKind, row.targetId, history)
    if (card) {
      db.update(mastery).set(card).where(and(eq(mastery.targetKind, row.targetKind), eq(mastery.targetId, row.targetId))).run()
    }
  }
}
