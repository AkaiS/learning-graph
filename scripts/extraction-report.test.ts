import assert from 'node:assert/strict'
import test from 'node:test'
import { pageDiff, report } from './extraction/report.ts'

const page = { title: 'Some_page', revision: 7 }
const unified = (lines: Array<string>) => `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,9 +1,9 @@\n${lines.join('\n')}\n`

await test('a page diff counts lost, new and changed text and names the section of each', () => {
  const shared = 'words both versions print '.repeat(10)
  const diff = pageDiff(page, unified([
    ' <article title="Some page">',
    ' ## Causes',
    '-[p1] A sentence the new version loses.',
    ' [p2] Same in both.',
    `-[p3] ${shared}as of 2025[update] ${shared}`,
    `+[p3] ${shared}as of 2025 ${shared}`,
    '+## Terms',
    '+[p4] Acute: A disease of a short-term nature.',
    '+[p4] Chronic: A disease that persists over time.',
    ' </article>',
  ]))
  assert.deepEqual([diff.added, diff.removed, diff.changed], [2, 1, 1])
  assert.deepEqual(diff.lines.filter((l) => l.startsWith('@@')), ['@@ Causes @@', '@@ Terms @@'])
  assert.ok(diff.lines.includes('- [p1] A sentence the new version loses.'))
  assert.ok(diff.lines.some((l) => l.startsWith('- [p3] …') && l.includes('2025[update]') && l.endsWith('…')))
  assert.ok(!diff.lines.some((l) => l.includes('Same in both') || l.includes('##')))
})

await test('a report stays within its limit and says how much it left out', () => {
  const long = pageDiff(page, unified(Array.from({ length: 900 }, (_, i) => `+[r${i}] ${'cell '.repeat(60)}`)))
  const text = report([long, { ...long }, pageDiff(page, '')], 'abcdef1234', 60_000, 'https://example.com/run')
  assert.ok(text.length <= 60_000 && text.length > 55_000, String(text.length))
  assert.match(text, /# \d+ more lines in the full report/)
  assert.match(text, /1 other page/)
  assert.match(report([pageDiff(page, '')], 'abcdef1234', 60_000), /Article extraction: unchanged/)
})
