import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'

/**
 * `column LIKE '%term%'` with `\`, `%` and `_` in the term matched literally.
 * SQLite LIKE has no escape character unless the query names one, so Drizzle's `like()` treats them as wildcards.
 */
export function sqlLike(column: SQLiteColumn, term: string): SQL {
  const pattern = `%${term.replaceAll(/[\\%_]/g, (c) => `\\${c}`)}%`
  return sql`${column} LIKE ${pattern} ESCAPE '\\'`
}
