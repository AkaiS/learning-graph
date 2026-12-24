import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { parse } from 'yaml'
import { z } from 'zod'

const root = path.resolve(import.meta.dirname, '..')
const Trigger = z.object({ paths: z.array(z.string()) })
const Workflow = z.object({ on: z.object({ pull_request: Trigger, push: Trigger }) })

/** Every file of this repo that `entry` imports, directly or through another file. Runs none of them. */
async function loadedFiles(entry: string): Promise<Array<string>> {
  const files: Array<string> = []
  await build({
    root,
    configFile: false,
    logLevel: 'error',
    build: { ssr: entry, write: false },
    plugins: [{
      name: 'list-files',
      moduleParsed({ id }) {
        const file = path.relative(root, id)
        if (path.isAbsolute(id) && !file.startsWith('..') && !file.startsWith('node_modules')) { files.push(file) }
      },
    }],
  })
  return files
}

// The workflow runs this too. A file outside the filter can only become part of extraction through
// an edit to a file inside it, so the PR that makes the filter stale always starts the workflow.
await test('the Article extraction workflow runs on a change to any file extraction loads', async () => {
  const workflow = Workflow.parse(parse(fs.readFileSync(path.join(root, '.github/workflows/extraction.yml'), 'utf8')))
  const files = await loadedFiles('scripts/extraction/print.ts')
  assert.ok(files.includes('server/articleText.ts'), `Expected server/articleText.ts among: ${files.join(', ')}`)
  for (const [trigger, { paths }] of Object.entries(workflow.on)) {
    const missed = files.filter((file) => !paths.some((glob) => path.matchesGlob(file, glob)))
    assert.deepEqual(missed, [], `Add these files to on.${trigger}.paths in .github/workflows/extraction.yml`)
  }
})
