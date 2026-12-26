import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeSource } from './arch/analyze.ts'
import { compareWithRatchet, evaluateFitness } from './arch/rules.ts'
import type { RatchetData } from './arch/rules.ts'

const ROOT = '/repo'

void test('flags hard boundary violations without allowing ratcheting', () => {
  const files = [
    analyzeSource(ROOT, 'server/bad.ts', `import Anthropic from '@anthropic-ai/sdk'\nexport const x = Anthropic`),
    analyzeSource(ROOT, 'shared/bad.ts', `import { foo } from '../server/foo'\nexport const y = foo`),
    analyzeSource(ROOT, 'src/lib/bad.ts', `import { Button } from '@/components/ui/button'\nexport const z = Button`),
    analyzeSource(ROOT, 'src/bad.ts', `import { db } from '../server/db'\nexport const w = db`),
  ]

  const violations = evaluateFitness(files)
  const rules = new Set(violations.map((v) => v.rule))
  assert.ok(rules.has('no-anthropic-sdk'))
  assert.ok(rules.has('shared-is-leaf'))
  assert.ok(rules.has('lib-is-pure'))
  assert.ok(rules.has('client-server-boundary'))

  const emptyRatchet: RatchetData = { maxComponentStatefulHooks: 10, entries: {} }
  const result = compareWithRatchet(violations, emptyRatchet)
  assert.equal(result.hardViolations.length, 4)
})

void test('keeps extension/ apart: it imports only extension/ and shared/, and the app never imports it', () => {
  const files = [
    analyzeSource(ROOT, 'extension/src/sidepanel.ts', `import { connectHost } from './hostBridge.ts'\nimport { parseAppMessage } from '../../shared/embedBridge.ts'\nexport const a = [connectHost, parseAppMessage]`),
    analyzeSource(ROOT, 'extension/src/bad.ts', `import { api } from '../../src/api.ts'\nexport const b = api`),
    analyzeSource(ROOT, 'src/bad.ts', `import { connectHost } from '../extension/src/hostBridge.ts'\nexport const c = connectHost`),
    analyzeSource(ROOT, 'server/bad.ts', `import { connectHost } from '../extension/src/hostBridge.ts'\nexport const d = connectHost`),
    analyzeSource(ROOT, 'shared/bad.ts', `import { connectHost } from '../extension/src/hostBridge.ts'\nexport const e = connectHost`),
  ]
  const violations = evaluateFitness(files)
  assert.deepEqual(
    violations.filter((v) => v.rule === 'extension-boundary').map((v) => v.file).sort(),
    ['extension/src/bad.ts', 'server/bad.ts', 'src/bad.ts'],
  )
  assert.ok(violations.some((v) => v.rule === 'shared-is-leaf' && v.file === 'shared/bad.ts'))
  assert.ok(violations.every((v) => v.hard))
})

void test('catches God components by stateful hook entanglement while allowing long pure views', () => {
  const pureViewLines = Array.from({ length: 250 }, (_, i) => `  <div key={${i}}>row {${i}}</div>`).join('\n')
  const pureView = analyzeSource(
    ROOT,
    'src/components/LongPureView.tsx',
    `export function LongPureView() {\n  return (\n    <div>\n${pureViewLines}\n    </div>\n  )\n}`,
  )

  const hooks = Array.from({ length: 12 }, (_, i) => `  const [s${i}] = useState(${i})`).join('\n')
  const godComponent = analyzeSource(
    ROOT,
    'src/components/GodPane.tsx',
    `import { useState } from 'react'\nexport function GodPane() {\n${hooks}\n  return <div />\n}`,
  )

  const violations = evaluateFitness([pureView, godComponent], 10)
  assert.equal(violations.length, 1)
  assert.equal(violations[0].rule, 'component-hook-entanglement')
  assert.equal(violations[0].file, 'src/components/GodPane.tsx')
  assert.equal(violations[0].value, 12)
})

function hookFile(count: number): string {
  const hooks = Array.from({ length: count }, (_, i) => `  const [s${i}] = useState(${i})`).join('\n')
  return `import { useState } from 'react'\nexport function useGod() {\n${hooks}\n}`
}

void test('applies the stateful hook limit to .ts hooks under src/, not only .tsx components', () => {
  const violations = evaluateFitness([
    analyzeSource(ROOT, 'src/components/reader-pane/useGod.ts', hookFile(11)),
    analyzeSource(ROOT, 'src/hooks/useAtLimit.ts', hookFile(10)),
  ], 10)
  assert.deepEqual(violations.map((v) => [v.rule, v.file, v.value]), [
    ['component-hook-entanglement', 'src/components/reader-pane/useGod.ts', 11],
  ])
})

void test('counts stateful hooks whose type argument is nested, and skips imports and declarations', () => {
  const file = analyzeSource(
    ROOT,
    'src/hooks/useTyped.ts',
    [
      "import { useEffect, useRef, useState } from 'react'",
      'export function useTyped() {',
      '  const [plain] = useState(0)',
      '  const [flat] = useState<string | null>(null)',
      '  const [nested] = useState<Array<Map<string, number>>>([])',
      '  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)',
      '  const [callback] = useState<(id: string) => void>(() => {})',
      '  React.useEffect(() => {})',
      '}',
      'function useReducer<T>(value: T) { return value }',
    ].join('\n'),
  )
  assert.deepEqual(file.hookCounts, { useState: 4, useRef: 1, useEffect: 1 })
})

void test('catches Goodhart shallow wrapper files inside feature directories', () => {
  const shallow = analyzeSource(
    ROOT,
    'src/components/reader-pane/TinyWrapper.tsx',
    `import { Button } from '@/components/ui/button'\nexport function TinyWrapper({ onClick }: { onClick: () => void }) {\n  return <Button onClick={onClick}>Go</Button>\n}`,
  )

  const violations = evaluateFitness([shallow])
  assert.equal(violations.length, 1)
  assert.equal(violations[0].rule, 'anti-shallow-module')
})

void test('allows own-feature internals and shared ui/layouts, but flags cross-feature internal imports', () => {
  const ownShell = analyzeSource(
    ROOT,
    'src/components/NodePanel.tsx',
    `import { NodeHeader } from '@/components/node-panel/NodeHeader'\nimport { Button } from '@/components/ui/button'\nexport function NodePanel() { return <><NodeHeader /><Button /></> }`,
  )
  const crossLeak = analyzeSource(
    ROOT,
    'src/components/GraphPane.tsx',
    `import { NodeHeader } from '@/components/node-panel/NodeHeader'\nexport function GraphPane() { return <NodeHeader /> }`,
  )

  const violations = evaluateFitness([ownShell, crossLeak])
  assert.equal(violations.length, 1)
  assert.equal(violations[0].rule, 'no-cross-feature-internals')
  assert.equal(violations[0].file, 'src/components/GraphPane.tsx')
})

void test('enforces ratchet ceilings, rejects regressions, and tightens on improvement', () => {
  const baseline: RatchetData = {
    maxComponentStatefulHooks: 10,
    entries: {
      'component-hook-entanglement:src/components/GodPane.tsx': 15,
      'component-hook-entanglement:src/components/CleanedPane.tsx': 14,
    },
  }

  const regressedHooks = Array.from({ length: 16 }, (_, i) => `  const [s${i}] = useState(${i})`).join('\n')
  const regressed = analyzeSource(
    ROOT,
    'src/components/GodPane.tsx',
    `import { useState } from 'react'\nexport function GodPane() {\n${regressedHooks}\n  return <div />\n}`,
  )
  const cleaned = analyzeSource(
    ROOT,
    'src/components/CleanedPane.tsx',
    `export function CleanedPane() { return <div /> }`,
  )
  const brandNewHooks = Array.from({ length: 11 }, (_, i) => `  const [s${i}] = useState(${i})`).join('\n')
  const brandNew = analyzeSource(
    ROOT,
    'src/components/NewHotspot.tsx',
    `import { useState } from 'react'\nexport function NewHotspot() {\n${brandNewHooks}\n  return <div />\n}`,
  )

  const violations = evaluateFitness([regressed, cleaned, brandNew], 10)
  const result = compareWithRatchet(violations, baseline)

  assert.equal(result.regressions.length, 1)
  assert.equal(result.regressions[0].violation.file, 'src/components/GodPane.tsx')
  assert.equal(result.newViolations.length, 1)
  assert.equal(result.newViolations[0].file, 'src/components/NewHotspot.tsx')
  assert.equal(result.tightenable.length, 1)
  assert.equal(result.tightenable[0].key, 'component-hook-entanglement:src/components/CleanedPane.tsx')
  assert.equal(result.tightenable[0].current, null)
  assert.equal(result.nextRatchet.entries['component-hook-entanglement:src/components/CleanedPane.tsx'], undefined)
  assert.equal(result.nextRatchet.entries['component-hook-entanglement:src/components/GodPane.tsx'], 15)
})

void test('flags dynamic #id selectors as hard violations and allows getElementById, CSS.escape and static ids', () => {
  const unsafe = [
    analyzeSource(ROOT, 'src/components/a.ts', 'export const a = (id: string) => document.querySelector(`#${id}`)'),
    analyzeSource(ROOT, 'src/components/b.ts', "export const b = (id: string) => root.querySelectorAll<HTMLElement>('#' + id)"),
    analyzeSource(ROOT, 'src/components/c.ts', 'export const c = (id: string) => document.querySelector(`#tab-${CSS.escape(id)}-${id}`)'),
  ]
  const violations = evaluateFitness(unsafe)
  assert.deepEqual(violations.map((v) => [v.rule, v.file]), [
    ['no-unsafe-hash-selector', 'src/components/a.ts'],
    ['no-unsafe-hash-selector', 'src/components/b.ts'],
    ['no-unsafe-hash-selector', 'src/components/c.ts'],
  ])
  const result = compareWithRatchet(violations, {
    maxComponentStatefulHooks: 10,
    entries: Object.fromEntries(violations.map((v) => [v.key, 1])),
  })
  assert.equal(result.hardViolations.length, 3)
  assert.equal(result.newViolations.length, 0)

  const safe = analyzeSource(
    ROOT,
    'src/components/safe.ts',
    [
      "export const root = document.querySelector('#root')",
      'export const fixed = document.querySelector(`#root`)',
      'export const byId = (id: string) => document.getElementById(id)',
      'export const escaped = (id: string) => document.querySelector(`#${CSS.escape(id)}`)',
      "export const concat = (id: string) => document.querySelectorAll('#' + CSS.escape(id))",
      '// document.querySelector(`#${id}`) in a comment',
    ].join('\n'),
  )
  assert.deepEqual(evaluateFitness([safe]), [])
})

const mutateBodyClass = (op: string) => `export function f() { document.body.classList.${op}('lg-resizing-x') }`

void test('flags document.body.classList mutations outside src/hooks/ as hard violations', () => {
  const leaks = ['add', 'remove', 'toggle'].map((op) => analyzeSource(ROOT, `src/components/${op}.ts`, mutateBodyClass(op)))
  const violations = evaluateFitness(leaks)
  assert.deepEqual(violations.map((v) => v.rule), Array(3).fill('no-direct-body-class-mutation'))
  const result = compareWithRatchet(violations, {
    maxComponentStatefulHooks: 10,
    entries: Object.fromEntries(violations.map((v) => [v.key, 1])),
  })
  assert.equal(result.hardViolations.length, 3)

  const allowed = [
    analyzeSource(ROOT, 'src/hooks/useDrag.ts', mutateBodyClass('add')),
    analyzeSource(ROOT, 'server/notClient.ts', mutateBodyClass('add')),
    analyzeSource(ROOT, 'src/components/reads.ts', "export const busy = () => document.body.classList.contains('lg-resizing-x')"),
  ]
  assert.deepEqual(evaluateFitness(allowed), [])
})

void test('flags imports into server/sourceIndex/ outside server/sourceIndex.ts as hard violations', () => {
  const leak = analyzeSource(ROOT, 'server/judge.ts', `import { searchBlocks } from './sourceIndex/query.ts'\nexport const s = searchBlocks`)
  const testLeak = analyzeSource(ROOT, 'server/sourceIndex.test.ts', `import { toMatch } from './sourceIndex/searchText.ts'\nexport const t = toMatch`)
  const allowed = [
    analyzeSource(ROOT, 'server/sourceIndex.ts', `export { searchBlocks } from './sourceIndex/query.ts'`),
    analyzeSource(ROOT, 'server/sourceIndex/query.ts', `import { toMatch } from './searchText.ts'\nexport const t = toMatch`),
    analyzeSource(ROOT, 'server/judge.ts', `import { searchBlocks } from './sourceIndex.ts'\nexport const s = searchBlocks`),
  ]

  const violations = evaluateFitness([leak, testLeak, ...allowed])
  assert.deepEqual(violations.map((v) => [v.rule, v.file]), [
    ['no-source-index-internals', 'server/judge.ts'],
    ['no-source-index-internals', 'server/sourceIndex.test.ts'],
  ])
  const result = compareWithRatchet(violations, {
    maxComponentStatefulHooks: 10,
    entries: Object.fromEntries(violations.map((v) => [v.key, 1])),
  })
  assert.equal(result.hardViolations.length, 2)
})

void test('flags hand-written guards against late async results as hard violations', () => {
  const guards = [
    'export function f() { let cancelled = false; return () => { cancelled = true } }',
    'export function f() { let seq = 0; const mine = ++seq; return mine }',
    'export function f() { if (fetchSeqRef.current !== mine) { return } }',
    'export function f() { return ++enterSeq.current }',
  ]
  const violations = evaluateFitness(guards.map((code, i) => analyzeSource(ROOT, `src/hooks/use${i}.ts`, code)))
  assert.deepEqual(violations.map((v) => v.rule), Array(4).fill('no-hand-written-stale-guard'))
  assert.ok(violations.every((v) => v.hard))

  const allowed = [
    analyzeSource(ROOT, 'src/hooks/useOk.ts', 'export function f() { const latest = createLatest(); return () => latest.cancel() }'),
    analyzeSource(ROOT, 'server/worker.ts', 'export function f() { let cancelled = false; return () => { cancelled = true } }'),
  ]
  assert.deepEqual(evaluateFitness(allowed), [])
})
