import assert from 'node:assert/strict'
import test from 'node:test'
import { candidateDirection } from './prerequisiteHeuristic.ts'
import type { HeuristicSignals } from './prerequisiteHeuristic.ts'

function pair(overrides: Partial<HeuristicSignals> = {}): HeuristicSignals {
  return {
    aId: 'a',
    bId: 'b',
    refsBToA: 0,
    refsAToB: 0,
    introBToA: 0,
    introAToB: 0,
    defBToA: null,
    defAToB: null,
    ...overrides,
  }
}

await test('one-sided lead definition with non-contradicting references picks prerequisite', () => {
  assert.equal(candidateDirection(pair({ defBToA: 'B is defined via A.', refsBToA: 3, refsAToB: 1 })), 'a')
  assert.equal(candidateDirection(pair({ defAToB: 'A is defined via B.', refsBToA: 1, refsAToB: 1 })), 'b')
})

await test('one-sided lead definition contradicted by reverse references is rejected', () => {
  // Umbrella article mentions subtopic in lead, but subtopic references umbrella much more.
  assert.equal(candidateDirection(pair({ defBToA: 'Software development includes testing.', refsBToA: 2, refsAToB: 17 })), null)
})

await test('two-sided lead definitions are rejected as mutual', () => {
  assert.equal(candidateDirection(pair({ defBToA: 'B uses A.', defAToB: 'A uses B.', refsBToA: 4, refsAToB: 1 })), null)
})

await test('introduction-grounded reference asymmetry picks prerequisite', () => {
  assert.equal(candidateDirection(pair({ introBToA: 1, introAToB: 0, refsBToA: 3, refsAToB: 1 })), 'a')
  assert.equal(candidateDirection(pair({ introBToA: 0, introAToB: 2, refsBToA: 0, refsAToB: 2 })), 'b')
})

await test('body-only reference asymmetry without introduction mention is rejected', () => {
  assert.equal(candidateDirection(pair({ introBToA: 0, introAToB: 0, refsBToA: 5, refsAToB: 0 })), null)
  assert.equal(candidateDirection(pair({ introBToA: 1, introAToB: 1, refsBToA: 5, refsAToB: 1 })), null)
})
