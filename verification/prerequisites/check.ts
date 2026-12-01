// npm run verify:prerequisites [-- --mutants] [-- --changes a,b]
//
// Checks PrerequisiteLabels.tla with TLC and replays its counterexamples
// against the real code. See .claude/skills/verify-prerequisite-labels/SKILL.md.
//
//   1. Anchors: the code lines the model mirrors are still there, and nothing
//      else writes the prerequisites table. A miss means the model may no longer
//      describe the code.
//   2. Sync: lists changes to the covered files since SYNC_COMMIT.
//   3. TLC on the code as it is (Changes = {}), one result per invariant.
//   4. labelRace.replay.ts: the counterexample path on the real code.
//   5. --mutants: each code variant in the model, which must break its invariant.
//   --changes a,b: instead of 3-5, one TLC run of every invariant with those code
//      variants (see Changes in PrerequisiteLabels.tla), to see what a planned change does.
//
// Exit 0 when every result matches EXPECTED below, 1 otherwise.

// oxlint-disable no-console -- command-line script

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// The commit at which PrerequisiteLabels.tla was last confirmed to describe the
// covered code. Move it only after that confirmation.
const SYNC_COMMIT = '2055334612a167de893545e0264099566de3fbc5'

const JAVA_TOOL = 'java@temurin-21.0.13+9.0.LTS'
const TLC_TOOL =
  'http:tla2tools[url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88]@1.7.4'

const here = import.meta.dirname
const root = path.resolve(here, '../..')
const out = path.join(here, 'out')

const COVERED = ['server/prerequisite.ts', 'server/index.ts', 'server/schema.ts', 'server/db.ts']

// Code the model mirrors. Each snippet must appear exactly once in its file.
const ANCHORS: Array<{ file: string; action: string; snippet: string }> = [
  { file: 'server/db.ts', action: 'DeleteNode (FK cascade)', snippet: "sqlite.pragma('foreign_keys = ON')" },
  { file: 'server/schema.ts', action: 'DeleteNode (FK cascade)', snippet: ".references(() => nodes.id, { onDelete: 'cascade' }),\n    // B" },
  { file: 'server/prerequisite.ts', action: 'one run at a time', snippet: 'next ??= current' },
  { file: 'server/prerequisite.ts', action: 'Step5Row label skip', snippet: 'if (row?.userLabel) { continue }' },
  { file: 'server/prerequisite.ts', action: 'Step5AndQueue queue filter', snippet: ".filter((r) => !r.userLabel && r.status !== 'dismissed' && pairs.has(r.pairKey))" },
  {
    file: 'server/prerequisite.ts',
    action: 'JudgeWrite (guards update with isNull(userLabel))',
    snippet:
      '      const outcome = await judgePrerequisite(row, pair)\n      const { changes } = db\n        .update(prerequisites)\n        .set(outcome)\n        .where(and(eq(prerequisites.id, row.id), isNull(prerequisites.userLabel)))\n        .run()',
  },
  { file: 'server/prerequisite.ts', action: 'EndRun', snippet: '  settleGraph()\n  return { judged, rows: listPrerequisites() }' },
  {
    file: 'server/prerequisite.ts',
    action: 'Flip / Dismiss settle',
    snippet: '  db.update(prerequisites).set(set).where(eq(prerequisites.id, id)).run()\n  settleGraph()\n  return true',
  },
  { file: 'server/prerequisite.ts', action: 'Settle: implied back to confirmed', snippet: "db.update(prerequisites).set({ status: 'confirmed' }).where(eq(prerequisites.status, 'implied')).run()" },
  { file: 'server/prerequisite.ts', action: 'BreakCycles', snippet: 'for (let cycle = findCycle(confirmed); cycle; cycle = findCycle(confirmed)) {' },
  { file: 'server/prerequisite.ts', action: 'Weakest (userLabel outweighs confidence)', snippet: 'return (r.userLabel ? 1e6 : 0) + confidence(r)' },
  { file: 'server/prerequisite.ts', action: 'Reduce', snippet: 'if (reachable(edge.prerequisiteId, edge.dependentId, confirmed, edge.id)) {' },
  { file: 'server/index.ts', action: 'Suggest route uses schedulePrerequisites', snippet: 'return c.json(await schedulePrerequisites())' },
  { file: 'server/index.ts', action: 'Flip / Dismiss route', snippet: "if (!labelPrerequisite(c.req.param('id'), action))" },
  {
    file: 'server/index.ts',
    action: 'DeleteNode settle',
    snippet: "  db.delete(nodes).where(eq(nodes.id, c.req.param('id'))).run()\n  // Its prerequisite rows are deleted with it; edges implied through it may now be the only path.\n  settleGraph()",
  },
]

// Every write to the prerequisites table, by file. A new writer is a new action the model lacks.
const WRITERS = { 'server/prerequisite.ts': 9 } satisfies Counts
const WRITER_DIRS = ['server', 'evals', 'shared']
// Every caller of suggestPrerequisites(), by file, outside // comments: the definition and schedulePrerequisites().
const SUGGEST_CALLS = { 'server/prerequisite.ts': 2 } satisfies Counts

const ALL = ['TypeOK', 'LabelKept', 'DismissedStaysDismissed', 'FlipKept', 'AcyclicWhenIdle', 'ImpliedHasPathWhenIdle'] as const
type Invariant = (typeof ALL)[number]

// Known findings: invariants the code at SYNC_COMMIT breaks. Keep a finding here
// until the code is fixed; never weaken the invariant instead.
const FINDINGS: Partial<Record<Invariant, string>> = {}

type Counts = Record<string, number>

interface Result {
  result: 'pass' | 'fail' | 'error'
  detail: string
  file: string
}

interface Tools {
  java: string
  jar: string
}

interface Run {
  name: string
  changes: Array<string>
  invariants: ReadonlyArray<Invariant>
  expect: 'pass' | 'fail'
  why: string
}

const BASELINE: Array<Run> = [
  { name: 'code', changes: [], invariants: ALL.filter((i) => !FINDINGS[i]), expect: 'pass', why: 'the code as it is' },
  ...ALL.flatMap((inv): Array<Run> => {
    const why = FINDINGS[inv]
    return why ? [{ name: `code-${inv}`, changes: [], invariants: [inv], expect: 'fail', why }] : []
  }),
]

const MUTANTS: Array<Run> = [
  { name: 'no-judge-label-guard-dismiss', changes: ['no_judge_label_guard'], invariants: ['DismissedStaysDismissed'], expect: 'fail', why: 'Step 6 without isNull(userLabel) guard (dismiss)' },
  { name: 'no-judge-label-guard-flip', changes: ['no_judge_label_guard'], invariants: ['FlipKept'], expect: 'fail', why: 'Step 6 without isNull(userLabel) guard (flip)' },
  { name: 'no-step5-label-skip', changes: ['no_step5_label_skip'], invariants: ['FlipKept'], expect: 'fail', why: 'Step 5 without its userLabel skip' },
  { name: 'no-cycle-break', changes: ['no_cycle_break'], invariants: ['AcyclicWhenIdle'], expect: 'fail', why: 'settleGraph() without findCycle' },
  { name: 'no-settle-on-delete', changes: ['no_settle_on_delete'], invariants: ['ImpliedHasPathWhenIdle'], expect: 'fail', why: 'DELETE /nodes/:id without settleGraph()' },
  { name: 'no-settle-on-flip', changes: ['no_settle_on_flip'], invariants: ['AcyclicWhenIdle'], expect: 'fail', why: 'labelPrerequisite() without settleGraph()' },
]

const BOUNDS = { nodes: ['n1', 'n2', 'n3'], maxRuns: 2, maxUserActs: 3 }

function sh(cmd: string, args: Array<string>, cwd = root) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })
}

function countIn(text: string, needle: string | RegExp): number {
  return typeof needle === 'string' ? text.split(needle).length - 1 : (text.match(needle) ?? []).length
}

function listTs(dir: string): Array<string> {
  return fs
    .readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts') && !f.includes('node_modules'))
    .map((f) => path.join(dir, f))
}

// Matches of re in each .ts file under WRITER_DIRS, outside // comment lines.
function countsByFile(re: RegExp): Counts {
  return Object.fromEntries(
    WRITER_DIRS.flatMap(listTs).flatMap((f) => {
      const code = fs.readFileSync(path.join(root, f), 'utf8').replaceAll(/^\s*\/\/.*$/gm, '')
      const n = countIn(code, re)
      return n ? [[f, n]] : []
    }),
  )
}

const byKey = ([x]: [string, number], [y]: [string, number]) => x.localeCompare(y)

function sameCounts(a: Counts, b: Counts): boolean {
  return JSON.stringify(Object.entries(a).sort(byKey)) === JSON.stringify(Object.entries(b).sort(byKey))
}

function checkAnchors(): Array<string> {
  const problems: Array<string> = []
  for (const a of ANCHORS) {
    const n = countIn(fs.readFileSync(path.join(root, a.file), 'utf8'), a.snippet)
    if (n !== 1) { problems.push(`${a.file}: [${a.action}] found ${n} times, expected 1:\n      ${a.snippet.replaceAll('\n', '\n      ')}`) }
  }
  const writers = countsByFile(/db\s*\.\s*(update|insert|delete)\(prerequisites\)/g)
  if (!sameCounts(writers, WRITERS)) { problems.push(`writes to the prerequisites table changed: ${JSON.stringify(writers)}, expected ${JSON.stringify(WRITERS)}`) }
  const calls = countsByFile(/\bsuggestPrerequisites\(/g)
  if (!sameCounts(calls, SUGGEST_CALLS)) { problems.push(`callers of suggestPrerequisites() changed: ${JSON.stringify(calls)}, expected ${JSON.stringify(SUGGEST_CALLS)}`) }
  return problems
}

function syncReport(): string {
  const log = sh('git', ['log', '--oneline', `${SYNC_COMMIT}..HEAD`, '--', ...COVERED]).stdout.trim()
  const dirty = sh('git', ['diff', '--stat', SYNC_COMMIT, '--', ...COVERED]).stdout.trim()
  if (!log && !dirty) { return `in sync: covered files unchanged since ${SYNC_COMMIT.slice(0, 7)}` }
  return `STALE: covered files changed since ${SYNC_COMMIT.slice(0, 7)}. Confirm the model still describes them.\n${log}\n${dirty}`
}

function tools(): Tools {
  const env = { ...process.env, MISE_CEILING_PATHS: here }
  const opts = { cwd: here, encoding: 'utf8' as const, env }
  const where = () => [spawnSync('mise', ['which', 'java', '--tool', JAVA_TOOL], opts), spawnSync('mise', ['where', TLC_TOOL], opts)]
  let [java, jar] = where()
  if (java.status !== 0 || jar.status !== 0) {
    const install = spawnSync('mise', ['install', JAVA_TOOL, TLC_TOOL], { ...opts, stdio: 'inherit' })
    if (install.error || install.status !== 0) { throw new Error('mise install failed; install mise (https://mise.jdx.dev) and retry') }
    ;[java, jar] = where()
  }
  return { java: java.stdout.trim(), jar: path.join(jar.stdout.trim(), 'tla2tools.jar') }
}

function config(r: Run): string {
  const changes = r.changes.map((c) => `"${c}"`).join(', ')
  return `CONSTANTS
  Nodes = {${BOUNDS.nodes.join(', ')}}
  MaxRuns = ${BOUNDS.maxRuns}
  MaxUserActs = ${BOUNDS.maxUserActs}
  Changes = {${changes}}
SPECIFICATION Spec
INVARIANTS ${r.invariants.join(' ')}
`
}

function tlc(t: Tools, r: Run): Result {
  const cfg = path.join(out, `${r.name}.cfg`)
  const file = path.join(out, `${r.name}.out`)
  fs.writeFileSync(cfg, config(r))
  const p = sh(t.java, ['-XX:+UseParallelGC', '-cp', t.jar, 'tlc2.TLC', '-workers', 'auto', '-cleanup', '-metadir', path.join(out, 'states', r.name), '-config', cfg, 'PrerequisiteLabels.tla'], here)
  fs.writeFileSync(file, p.stdout + p.stderr)
  const violated = /Invariant (\w+) is violated/.exec(p.stdout)?.[1]
  const states = /([\d,]+) distinct states found, 0 states left on queue/.exec(p.stdout)?.[1] ?? '?'
  if (violated) { return { result: 'fail', detail: `${violated} violated`, file } }
  if (p.stdout.includes('No error has been found')) { return { result: 'pass', detail: `${states} distinct states`, file } }
  return { result: 'error', detail: 'TLC did not finish; read the .out file', file }
}

function replay(): Result {
  const file = path.join(out, 'replay.out')
  const p = sh(process.execPath, ['--experimental-test-module-mocks', '--import', 'tsx', '--test', path.join(here, 'labelRace.replay.ts')])
  fs.writeFileSync(file, p.stdout + p.stderr)
  const pass = Number(/^# pass (\d+)/m.exec(p.stdout)?.[1] ?? -1)
  const fail = Number(/^# fail (\d+)/m.exec(p.stdout)?.[1] ?? -1)
  if (pass < 0 || fail < 0) { return { result: 'error', detail: 'node --test did not run', file } }
  return { result: fail > 0 ? 'fail' : 'pass', detail: `${pass} pass, ${fail} fail`, file }
}

function main() {
  const withMutants = process.argv.includes('--mutants')
  fs.mkdirSync(out, { recursive: true })
  let ok = true

  const anchors = checkAnchors()
  console.log(anchors.length === 0 ? 'anchors: ok' : `anchors: MISSING. The model may not describe the code.\n  ${anchors.join('\n  ')}`)
  if (anchors.length > 0) { ok = false }
  console.log(`sync: ${syncReport()}`)

  const t = tools()
  const i = process.argv.indexOf('--changes')
  // --changes: instead of the baseline, one run of the invariants that hold on the code, then each
  // known-finding invariant on its own (reported, not counted: TLC stops at the first violation).
  const changes = (process.argv[i + 1] ?? '').split(',')
  const why = `with ${changes.join(', ')}`
  const whatIf: Array<Run & { info?: boolean }> =
    i === -1
      ? []
      : [
          { name: 'changes', changes, invariants: ALL.filter((inv) => !FINDINGS[inv]), expect: 'pass', why },
          ...ALL.flatMap((inv) => {
            const finding = FINDINGS[inv]
            return finding ? [{ name: `changes-${inv}`, changes, invariants: [inv], expect: 'pass' as const, why: `${why}; ${finding}`, info: true }] : []
          }),
        ]
  const runs: Array<Run & { info?: boolean }> = whatIf.length > 0 ? whatIf : [...BASELINE, ...(withMutants ? MUTANTS : [])]
  for (const r of runs) {
    const res = tlc(t, r)
    const match = res.result === r.expect
    const info = r.info === true
    if (!match && !info) { ok = false }
    const tag = info ? (match ? 'finding fixed' : 'finding open') : match ? (r.expect === 'fail' ? (r.changes.length === 0 ? 'KNOWN FINDING' : 'caught') : 'ok') : 'UNEXPECTED'
    console.log(`tlc ${r.name.padEnd(36)} ${res.result.padEnd(5)} expected ${r.expect.padEnd(5)} ${tag.padEnd(13)} ${res.detail}  (${r.why}) -> ${path.relative(root, res.file)}`)
  }

  if (whatIf.length > 0) {
    console.log(ok ? '\nRESULT: every invariant holds with these changes.' : '\nRESULT: an invariant breaks with these changes.')
    process.exit(ok ? 0 : 1)
  }

  const findingsOpen = Object.keys(FINDINGS).length > 0
  const rep = replay()
  const repExpect = findingsOpen ? 'fail' : 'pass'
  if (rep.result !== repExpect) { ok = false }
  console.log(`replay labelRace.replay.ts                ${rep.result.padEnd(5)} expected ${repExpect.padEnd(5)} ${rep.result === repExpect ? (findingsOpen ? 'KNOWN FINDING' : 'ok') : 'UNEXPECTED'}  ${rep.detail} -> ${path.relative(root, rep.file)}`)

  console.log(ok ? '\nRESULT: every check matches its expectation.' : '\nRESULT: MISMATCH. Read the lines marked UNEXPECTED or MISSING.')
  process.exit(ok ? 0 : 1)
}

main()
