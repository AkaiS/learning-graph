import assert from 'node:assert/strict'
import test from 'node:test'
import { candidateDirection, namesPart } from './prerequisiteHeuristic.ts'
import type { HeuristicSignals } from './prerequisiteHeuristic.ts'

function pair(overrides: Partial<HeuristicSignals> = {}): HeuristicSignals {
  return {
    aId: 'a',
    bId: 'b',
    nameParent: null,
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

await test('a one-word name inside the other name picks it as prerequisite over references and definitions', () => {
  // Measured on Matrix (a) vs Matrix multiplication (b): the general article says the compound 15 times,
  // and an incidental "multiplication" link in Matrix's lead reads as a definition.
  const matrix = pair({ nameParent: 'a', refsBToA: 1, refsAToB: 15, introBToA: 1, introAToB: 1, defBToA: 'B is a binary operation that produces a matrix.', defAToB: 'A satisfies properties of addition and multiplication.' })
  assert.equal(candidateDirection(matrix), 'a')
  assert.equal(candidateDirection({ ...matrix, nameParent: null }), null)
})

await test('namesPart finds a one-word name, singular or plural, among the words of a longer name', () => {
  assert.equal(namesPart('matrix', 'matrix multiplication'), true)
  assert.equal(namesPart('matrix', 'identity matrix'), true)
  assert.equal(namesPart('matrix', 'sparse matrices'), true)
  assert.equal(namesPart('vertebra', 'thoracic vertebrae'), true)
  assert.equal(namesPart('signal', 'digital signal'), true)
})

await test('namesPart rejects equal names, multi-word parts, and partial words', () => {
  assert.equal(namesPart('work', 'work'), false)
  assert.equal(namesPart('electric potential', 'electric potential energy'), false)
  assert.equal(namesPart('magnetism', 'electromagnetism'), false)
  assert.equal(namesPart('vertebra', 'vertebrate'), false)
  assert.equal(namesPart('cod', 'source code'), false)
})
