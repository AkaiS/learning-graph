// Integration test for article extraction. Runs the app's extraction from the commit this branch
// starts from and from the working tree on the same Wikipedia pages, and reports what differs.
// A difference is a result to review, not a failure. Only a crash or a failed download exits 1.
// Usage: npm run test:extraction [-- --base <ref>] [--out <dir>] [--full-report-url <url>]
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { downloadPages, readPages } from './pages.ts'
import { COMMENT_CHARS, pageDiff, report } from './report.ts'

const { values: args } = parseArgs({
  options: {
    base: { type: 'string', default: 'origin/main' },
    out: { type: 'string', default: 'data/extraction-report' },
    'full-report-url': { type: 'string' },
  },
})
const root = path.resolve(import.meta.dirname, '../..')
const pagesFile = path.join(import.meta.dirname, 'pages.json')
const htmlDir = path.join(root, 'data/extraction-pages')
const outDir = path.resolve(root, args.out)
const MAX_BUFFER = 256 * 1024 * 1024
/** GitHub rejects a job summary over 1 MiB. */
const SUMMARY_CHARS = 900_000

const git = (...argv: Array<string>) => execFileSync('git', argv, { cwd: root, encoding: 'utf8' }).trim()

const pages = readPages(pagesFile)
await downloadPages(pages, htmlDir)
const base = git('merge-base', args.base, 'HEAD')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-extraction-'))
try {
  const before = printPages(checkOut(base), 'before')
  const after = printPages(root, 'after')
  const diffs = pages.map((page) => {
    const file = `${page.revision}.txt`
    const diff = spawnSync(
      'git',
      ['diff', '--no-index', '--no-color', '--no-ext-diff', '--text', '-U1000000', path.join(before, file), path.join(after, file)],
      { encoding: 'utf8', maxBuffer: MAX_BUFFER },
    )
    if (diff.status !== 0 && diff.status !== 1) { throw new Error(`git diff failed for ${page.title}: ${diff.stderr}`) }
    return pageDiff(page, diff.stdout)
  })
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'comment.md'), report(diffs, base, COMMENT_CHARS, args['full-report-url']))
  fs.writeFileSync(path.join(outDir, 'full.md'), report(diffs, base, SUMMARY_CHARS))
  for (const d of diffs) { console.log(`${d.page.title}: ${d.added} added, ${d.removed} removed, ${d.changed} changed`) }
  console.log(`\nReport: ${path.join(outDir, 'full.md')}`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}

function lock(app: string): string {
  return fs.readFileSync(path.join(app, 'package-lock.json'), 'utf8')
}

/** The files of commit `sha` in a temporary folder, with the packages its lockfile names. */
function checkOut(sha: string): string {
  const dir = path.join(work, 'app')
  fs.mkdirSync(dir)
  const archive = path.join(work, 'app.tar')
  git('archive', '--output', archive, sha)
  execFileSync('tar', ['-xf', archive, '-C', dir])
  if (lock(dir) === lock(root)) { fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules')) }
  else { execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' }) }
  // A commit from before this test existed gets this version's print.ts.
  const scripts = path.join(dir, 'scripts/extraction')
  if (!fs.existsSync(scripts)) { fs.cpSync(import.meta.dirname, scripts, { recursive: true }) }
  return dir
}

function printPages(app: string, name: string): string {
  const texts = path.join(work, name)
  fs.mkdirSync(texts)
  execFileSync(path.join(app, 'node_modules/.bin/tsx'), ['scripts/extraction/print.ts', pagesFile, htmlDir, texts], {
    cwd: app,
    env: { ...process.env, LG_DB_PATH: path.join(work, `${name}.db`) },
    stdio: 'inherit',
  })
  return texts
}
