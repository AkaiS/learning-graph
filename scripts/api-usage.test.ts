import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { collectSourceFiles } from './arch/analyze.ts'

const ROOT = path.join(import.meta.dirname, '..')
const API = 'src/api.ts'
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')

// Knip reports unused exports, but not unused members of the exported `api` object.
void test('every method of `api` in src/api.ts is called: delete a method with its last caller', () => {
  const [, members] = read(API).split('export const api = {')
  const methods = [...members.matchAll(/^ {2}(\w+)[:(]/gm)].map((m) => m[1])
  assert.ok(methods.length > 0)
  const callers = collectSourceFiles(ROOT).filter((file) => file.startsWith('src/') && file !== API).map(read).join('\n')
  const called = new Set([...callers.matchAll(/\bapi\s*\.\s*(\w+)/g)].map((m) => m[1]))
  assert.deepEqual(methods.filter((method) => !called.has(method)), [])
})
