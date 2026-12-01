// npm run prereq:report
// Precision of prerequisite edges, from the user's dismiss and flip labels
// (docs/plans/prerequisite-edges.md, Step 8). Recall is not measurable: nothing
// records which true prerequisites were missed.

import { db } from './db.ts'
import { prerequisites } from './schema.ts'

const rows = db
  .select()
  .from(prerequisites)
  .all()
  .filter((r) => r.verdict === 'prerequisite' || r.verdict === 'reversed')

const SIGNAL_NAMES = new Map([
  ['definition', 'definition quote'],
  ['asymmetry', 'reference asymmetry'],
  ['both', 'both'],
])
const signal = (r: (typeof rows)[number]) => SIGNAL_NAMES.get(r.signal) ?? r.signal

const groups = new Map<string, typeof rows>([['all', rows]])
for (const r of rows) { groups.set(signal(r), [...(groups.get(signal(r)) ?? []), r]) }

console.log('Proposed prerequisite edges (confirmed or implied, plus any the user dismissed or flipped)\n')
for (const [name, group] of groups) {
  const wrong = group.filter((r) => r.userLabel).length
  const pct = group.length ? Math.round((100 * (group.length - wrong)) / group.length) : 0
  console.log(`${name.padEnd(20)} ${group.length} edges, ${wrong} dismissed or flipped, precision ${pct}%`)
}
console.log('\nPrecision counts an edge correct until the user dismisses or flips it, so it is an upper bound.')
