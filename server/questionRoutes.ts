import { randomUUID } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { errorMessage } from '../shared/errorMessage.ts'
import { answerIndexedQuestion, answerQuestion } from './answer.ts'
import { db } from './db.ts'
import { toQuestionEntry } from './entries.ts'
import { nodes, questions } from './schema.ts'
import { blockSectionId, ensureWebSourceIndexed } from './sourceIndex.ts'
import { nodeArticle } from './sources.ts'

export const questionRoutes = new Hono()

const now = () => new Date().toISOString()

type QuestionSource = { sourceDocId: string | null; sourceSectionId: number | null }
type Failure = { error: string; status: 400 | 404 }

function optionalId(error: string) {
  return z.string({ error }).min(1, { error }).nullish().transform((id) => id ?? null)
}

const ReadingPositionBody = z.object({
  webSourceId: optionalId('webSourceId must be a web source id'),
  readingBlockId: optionalId('readingBlockId must be a block id'),
})

/** The indexed Source a Question asks about, and the section of the block the learner was reading. */
function questionSource(body: unknown): QuestionSource | Failure {
  const parsed = ReadingPositionBody.safeParse(body)
  if (!parsed.success) { return { error: parsed.error.issues[0].message, status: 400 } }
  const { webSourceId, readingBlockId } = parsed.data
  if (webSourceId === null) {
    return readingBlockId === null
      ? { sourceDocId: null, sourceSectionId: null }
      : { error: 'A reading position needs a web source', status: 400 }
  }
  const sourceDocId = ensureWebSourceIndexed(webSourceId)
  if (!sourceDocId) { return { error: 'Web source not found', status: 404 } }
  return { sourceDocId, sourceSectionId: readingBlockId === null ? null : blockSectionId(sourceDocId, readingBlockId) }
}

questionRoutes.get('/nodes/:id/questions', (c) => {
  const rows = db
    .select()
    .from(questions)
    .where(eq(questions.nodeId, c.req.param('id')))
    .orderBy(asc(questions.createdAt))
    .all()
  return c.json(rows.map(toQuestionEntry))
})

questionRoutes.post('/nodes/:id/questions', async (c) => {
  const body = await c.req.json<{ text?: string }>()
  const text = body.text?.trim()
  if (!text) { return c.json({ error: 'text is required' }, 400) }
  const source = questionSource(body)
  if ('error' in source) { return c.json({ error: source.error }, source.status) }
  const row = db
    .insert(questions)
    .values({ id: randomUUID(), nodeId: c.req.param('id'), text, createdAt: now(), ...source })
    .returning()
    .get()
  return c.json(toQuestionEntry(row), 201)
})

questionRoutes.post('/questions/:id/answer', async (c) => {
  const entry = db.select().from(questions).where(eq(questions.id, c.req.param('id'))).get()
  if (!entry) { return c.json({ error: 'not found' }, 404) }
  const node = db.select().from(nodes).where(eq(nodes.id, entry.nodeId)).get()
  if (!node) { return c.json({ error: 'Node not found' }, 404) }
  try {
    const title = entry.sourceDocId ? null : await nodeArticle(node)
    const result = entry.sourceDocId
      ? await answerIndexedQuestion(entry.text, node.term, entry.sourceDocId, entry.sourceSectionId ?? undefined)
      : await answerQuestion(entry.text, node.term, title ? [title] : [])
    const row = db
      .update(questions)
      .set({ answer: result.text, answerSourcePassages: result.sourcePassages, answeredAt: now() })
      .where(eq(questions.id, entry.id))
      .returning()
      .get()
    return c.json(toQuestionEntry(row).answer)
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})

questionRoutes.delete('/questions/:id', (c) => {
  db.delete(questions).where(eq(questions.id, c.req.param('id'))).run()
  return c.body(null, 204)
})
