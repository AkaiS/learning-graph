import { randomUUID } from 'node:crypto'
import { link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sha256 } from './assemble.ts'

const HASH = /^[a-f0-9]{64}$/

export interface StoredPdf {
  hash: string
  path: string
  /** False when the same bytes were already stored. */
  created: boolean
}

export interface PdfStore {
  put(bytes: Uint8Array): Promise<StoredPdf>
  get(hash: string): Promise<Uint8Array | null>
  has(hash: string): Promise<boolean>
  delete(hash: string): Promise<boolean>
}

/**
 * Keeps raw PDFs on local disk as `<dir>/<sha256>.pdf`. The same bytes always land in the same
 * file, and a write goes to a temporary file first, so a crash never leaves a partial PDF.
 */
export function createPdfStore(dir: string): PdfStore {
  const fileFor = (hash: string) => {
    if (!HASH.test(hash)) { throw new TypeError(`Not a sha256 hex hash: ${JSON.stringify(hash)}`) }
    return path.join(dir, `${hash}.pdf`)
  }

  return {
    async put(bytes) {
      // A copy, so a caller that reuses its buffer cannot change what is written under this hash.
      const copy = new Uint8Array(bytes)
      const hash = sha256(copy)
      const file = fileFor(hash)
      if (await exists(file)) { return { hash, path: file, created: false } }
      await mkdir(dir, { recursive: true })
      const temp = path.join(dir, `.${hash}.${randomUUID()}.tmp`)
      try {
        await writeFile(temp, copy, { flag: 'wx' })
        // link, unlike rename, fails when the file exists, so only one concurrent writer reports `created`.
        const created = await link(temp, file).then(
          () => true,
          (error: unknown) => {
            if (hasCode(error, 'EEXIST')) { return false }
            throw error
          },
        )
        return { hash, path: file, created }
      } finally {
        await rm(temp, { force: true })
      }
    },

    async get(hash) {
      try {
        return new Uint8Array(await readFile(fileFor(hash)))
      } catch (error) {
        if (hasCode(error, 'ENOENT')) { return null }
        throw error
      }
    },

    async has(hash) {
      return exists(fileFor(hash))
    },

    async delete(hash) {
      const file = fileFor(hash)
      if (!(await exists(file))) { return false }
      await rm(file, { force: true })
      return true
    },
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (hasCode(error, 'ENOENT')) { return false }
    throw error
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}
