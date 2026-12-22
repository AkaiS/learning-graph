import { randomUUID } from 'node:crypto'
import { and, eq, inArray, notInArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { errorMessage } from '../shared/errorMessage.ts'
import { db } from './db.ts'
import {
  deleteJudgments,
  JudgmentTargetGoneError,
  linkedNodeIds,
  nodeNotes,
  noteJoinedNode,
  noteLeftNode,
  runJudge,
  toNoteEntries,
  toNoteEntry,
} from './entries.ts'
import { loadSources } from './judge.ts'
import type { judgeAgainst, Source } from './judge.ts'
import { judgePdfNote } from './pdfJudge.ts'
import { noteNodes, nodes, notes, sourceDocs, sourceSections, webSources } from './schema.ts'
import { prefetchSourceClaims } from './sourceClaims.ts'
import { ensureWebSourceIndexed } from './sourceIndex.ts'
import { nodeArticle } from './sources.ts'
import { loadWebSource } from './webSources.ts'

export const noteRoutes = new Hono()

type NoteRow = typeof notes.$inferSelect
type Failure = { error: string; status: 400 | 404 }

const now = () => new Date().toISOString()

function parseNodeIds(raw: unknown): Array<string> | null {
  if (raw === undefined || raw === null) { return [] }
  if (!Array.isArray(raw) || !raw.every((id): id is string => typeof id === 'string' && id.length > 0)) { return null }
  return [...new Set(raw)]
}

function missingNodes(ids: Array<string>): Array<string> {
  if (ids.length === 0) { return [] }
  const found = new Set(db.select({ id: nodes.id }).from(nodes).where(inArray(nodes.id, ids)).all().map((n) => n.id))
  return ids.filter((id) => !found.has(id))
}

/** Where in a Web Source the reader was when writing a Note. judgePdfNote starts its window there. */
type ReadingAnchor = Pick<NoteRow, 'sourceSectionId' | 'sourcePage' | 'readingBlockId'>

const NO_ANCHOR: ReadingAnchor = { sourceSectionId: null, sourcePage: null, readingBlockId: null }

function positiveInteger(field: string) {
  const error = `${field} must be a positive integer`
  return z.int({ error }).positive({ error }).nullish().transform((n) => n ?? null)
}

const ReadingAnchorBody = z.object({
  sourceSectionId: positiveInteger('sourceSectionId'),
  sourcePage: positiveInteger('sourcePage'),
  readingBlockId: z
    .string({ error: 'readingBlockId must be a block id' })
    .min(1, { error: 'readingBlockId must be a block id' })
    .nullish()
    .transform((id) => id ?? null),
}) satisfies z.ZodType<ReadingAnchor>

/** True when the section belongs to the indexed Source of this Web Source. */
function sectionInWebSource(sectionId: number, webSourceId: string): boolean {
  return !!db
    .select({ id: sourceSections.id })
    .from(sourceSections)
    .innerJoin(sourceDocs, eq(sourceDocs.id, sourceSections.docId))
    .where(and(eq(sourceSections.id, sectionId), eq(sourceDocs.webSourceId, webSourceId)))
    .get()
}

function findNote(id: string): NoteRow | undefined {
  return db.select().from(notes).where(eq(notes.id, id)).get()
}

function createNote(text: string, webSourceId: string | null, nodeIds: Array<string>, anchor = NO_ANCHOR): { note: NoteRow } | Failure {
  if (!webSourceId && nodeIds.length === 0) { return { error: 'A note needs a web source or a concept', status: 400 } }
  if (!webSourceId && Object.values(anchor).some((v) => v !== null)) { return { error: 'A reading position needs a web source', status: 400 } }
  if (webSourceId && !db.select({ id: webSources.id }).from(webSources).where(eq(webSources.id, webSourceId)).get()) {
    return { error: 'Web source not found', status: 404 }
  }
  if (webSourceId && anchor.sourceSectionId !== null && !sectionInWebSource(anchor.sourceSectionId, webSourceId)) {
    return { error: 'sourceSectionId is not a section of this web source', status: 400 }
  }
  if (missingNodes(nodeIds).length > 0) { return { error: 'Concept not found', status: 404 } }
  const at = now()
  const note = db.transaction((tx) => {
    const row = tx.insert(notes).values({ id: randomUUID(), webSourceId, text, createdAt: at, ...anchor }).returning().get()
    for (const nodeId of nodeIds) { tx.insert(noteNodes).values({ noteId: row.id, nodeId, linkedAt: at }).run() }
    return row
  })
  return { note }
}

noteRoutes.get('/nodes/:id/notes', (c) => {
  const nodeId = c.req.param('id')
  const rows = nodeNotes(nodeId)
  prefetchSourceClaims(nodeId, c.req.query('domainId') || null)
  return c.json(toNoteEntries(rows))
})

noteRoutes.post('/nodes/:id/notes', async (c) => {
  const body = await c.req.json<{ text?: string; domainId?: string | null }>()
  const text = body.text?.trim()
  if (!text) { return c.json({ error: 'text is required' }, 400) }
  const nodeId = c.req.param('id')
  const result = createNote(text, null, [nodeId])
  if ('error' in result) { return c.json({ error: result.error }, result.status) }
  noteJoinedNode(nodeId, body.domainId ?? null)
  return c.json(toNoteEntry(result.note), 201)
})

noteRoutes.post('/notes', async (c) => {
  const body = await c.req.json<{ text?: string; webSourceId?: string | null; nodeIds?: unknown; domainId?: string | null }>()
  const text = body.text?.trim()
  if (!text) { return c.json({ error: 'text is required' }, 400) }
  const nodeIds = parseNodeIds(body.nodeIds)
  if (!nodeIds) { return c.json({ error: 'nodeIds must be a list of concept ids' }, 400) }
  const anchor = ReadingAnchorBody.safeParse(body)
  if (!anchor.success) { return c.json({ error: anchor.error.issues[0].message }, 400) }
  const result = createNote(text, body.webSourceId || null, nodeIds, anchor.data)
  if ('error' in result) { return c.json({ error: result.error }, result.status) }
  for (const nodeId of nodeIds) { noteJoinedNode(nodeId, body.domainId ?? null) }
  return c.json(toNoteEntry(result.note), 201)
})

noteRoutes.put('/notes/:id/nodes/:nodeId', (c) => {
  const note = findNote(c.req.param('id'))
  if (!note) { return c.json({ error: 'not found' }, 404) }
  const nodeId = c.req.param('nodeId')
  if (missingNodes([nodeId]).length > 0) { return c.json({ error: 'Concept not found' }, 404) }
  const linked = db.insert(noteNodes).values({ noteId: note.id, nodeId, linkedAt: now() }).onConflictDoNothing().run()
  if (linked.changes > 0) { noteJoinedNode(nodeId, c.req.query('domainId') || null) }
  return c.json(toNoteEntry(note))
})

noteRoutes.delete('/notes/:id/nodes/:nodeId', (c) => {
  const note = findNote(c.req.param('id'))
  if (!note) { return c.json({ error: 'not found' }, 404) }
  const nodeId = c.req.param('nodeId')
  const linked = linkedNodeIds([note.id]).get(note.id) ?? []
  if (!linked.includes(nodeId)) { return c.json(toNoteEntry(note)) }
  if (!note.webSourceId && linked.length === 1) {
    return c.json({ error: 'This note was written on this concept. Delete the note instead.' }, 400)
  }
  db.delete(noteNodes).where(and(eq(noteNodes.noteId, note.id), eq(noteNodes.nodeId, nodeId))).run()
  noteLeftNode(nodeId)
  return c.json(toNoteEntry(note))
})

noteRoutes.patch('/notes/:id', async (c) => {
  const note = findNote(c.req.param('id'))
  if (!note) { return c.json({ error: 'not found' }, 404) }
  const body = await c.req.json<{ nodeIds?: unknown; domainId?: string | null }>()
  if (body.nodeIds === undefined) { return c.json({ error: 'nothing to update' }, 400) }
  const nodeIds = parseNodeIds(body.nodeIds)
  if (!nodeIds) { return c.json({ error: 'nodeIds must be a list of concept ids' }, 400) }
  if (!note.webSourceId && nodeIds.length === 0) {
    return c.json({ error: 'A note without a web source needs at least one concept' }, 400)
  }
  if (missingNodes(nodeIds).length > 0) { return c.json({ error: 'Concept not found' }, 404) }
  const before = linkedNodeIds([note.id]).get(note.id) ?? []
  const at = now()
  db.transaction((tx) => {
    tx.delete(noteNodes)
      .where(and(eq(noteNodes.noteId, note.id), nodeIds.length > 0 ? notInArray(noteNodes.nodeId, nodeIds) : undefined))
      .run()
    for (const nodeId of nodeIds) {
      tx.insert(noteNodes).values({ noteId: note.id, nodeId, linkedAt: at }).onConflictDoNothing().run()
    }
  })
  for (const nodeId of before.filter((id) => !nodeIds.includes(id))) { noteLeftNode(nodeId) }
  for (const nodeId of nodeIds.filter((id) => !before.includes(id))) { noteJoinedNode(nodeId, body.domainId ?? null) }
  return c.json(toNoteEntry(note))
})

noteRoutes.delete('/notes/:id', (c) => {
  const id = c.req.param('id')
  const linked = linkedNodeIds([id]).get(id) ?? []
  db.transaction(() => {
    deleteJudgments('note', [id])
    db.delete(notes).where(eq(notes.id, id)).run()
  })
  for (const nodeId of linked) { noteLeftNode(nodeId) }
  return c.body(null, 204)
})

interface JudgeInput {
  context: string
  sources: Array<Source>
  /** Replaces judgeAgainst for a PDF Source, which is judged through its block index. */
  judge?: typeof judgeAgainst
}

/**
 * What a Note is judged against. A Note written on a Web Source is judged only against that
 * Web Source; a PDF Source is indexed first and judged through judgePdfNote, which picks the
 * window of the PDF. Any other Note is judged against the Wikipedia article of the Concept Node
 * it was first linked to, with the same context sentence as before Web Sources existed.
 */
export async function noteJudgeInput(note: NoteRow): Promise<JudgeInput | Failure> {
  const firstNodeId = linkedNodeIds([note.id]).get(note.id)?.[0]
  const node = firstNodeId ? db.select().from(nodes).where(eq(nodes.id, firstNodeId)).get() : undefined
  if (note.webSourceId) {
    const readingContext = (title: string) =>
      node
        ? `The statement is the learner's note about the concept "${node.term}", written while reading the web article "${title}".`
        : `The statement is the learner's note written while reading the web article "${title}".`
    const row = db
      .select({ title: webSources.title, captureMethod: webSources.captureMethod })
      .from(webSources)
      .where(eq(webSources.id, note.webSourceId))
      .get()
    const docId = row?.captureMethod === 'pdf_upload' ? ensureWebSourceIndexed(note.webSourceId) : null
    if (row && docId) {
      const anchor = { sectionId: note.sourceSectionId, page: note.sourcePage, readingBlockId: note.readingBlockId }
      return {
        context: readingContext(row.title),
        sources: [],
        judge: (statement, context) => judgePdfNote(statement, context, docId, anchor),
      }
    }
    const source = loadWebSource(note.webSourceId, [note.text])
    if (!source) { return { error: 'Web source not found', status: 404 } }
    return { context: readingContext(source.title), sources: [source] }
  }
  if (!node) { return { error: 'Node not found', status: 404 } }
  const title = await nodeArticle(node)
  const context = `The statement is the learner's note about the concept "${node.term}".`
  return { context, sources: await loadSources(title ? [title] : [], [note.text]) }
}

noteRoutes.post('/notes/:id/judge', async (c) => {
  const note = findNote(c.req.param('id'))
  if (!note) { return c.json({ error: 'not found' }, 404) }
  try {
    const input = await noteJudgeInput(note)
    if ('error' in input) { return c.json({ error: input.error }, input.status) }
    return c.json(await runJudge('note', note.id, note.text, input.context, input.sources, input.judge))
  } catch (error) {
    if (error instanceof JudgmentTargetGoneError) { return c.json({ error: error.message }, 404) }
    return c.json({ error: errorMessage(error) }, 502)
  }
})
