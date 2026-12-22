import { randomUUID } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { errorMessage } from '../shared/errorMessage.ts'
import { answerIndexedQuestion, answerQuestion } from './answer.ts'
import { db } from './db.ts'
import { toQuestionEntry } from './entries.ts'
import { nodes, questions, sourceDocs, sourceSections } from './schema.ts'
import { nodeArticle } from './sources.ts'

export const questionRoutes = new Hono()

const now = () => new Date().toISOString()

type QuestionSource = { sourceDocId: string | null; sourceSectionId: number | null }
type Failure = { error: string; status: 400 | 404 }

const SECTION_ERROR = 'sourceSectionId must be a positive integer'
const SOURCE_ERROR = 'sourceDocId must be a source id'

const QuestionSourceBody = z.object({
  sourceDocId: z
    .string({ error: SOURCE_ERROR })
    .min(1, { error: SOURCE_ERROR })
    .nullish()
    .transform((id) => id ?? null),
  sourceSectionId: z
    .int({ error: SECTION_ERROR })
    .positive({ error: SECTION_ERROR })
    .nullish()
    .transform((id) => id ?? null),
}) satisfies z.ZodType<QuestionSource>

/**
 * The indexed Source a Question asks about. A section alone names its Source; a section given
 * with a Source must be one of that Source's sections.
 */
function questionSource(body: unknown): QuestionSource | Failure {
  const parsed = QuestionSourceBody.safeParse(body)
  if (!parsed.success) { return { error: parsed.error.issues[0].message, status: 400 } }
  const { sourceDocId, sourceSectionId } = parsed.data
  if (sourceSectionId !== null) {
    const section = db.select({ docId: sourceSections.docId }).from(sourceSections).where(eq(sourceSections.id, sourceSectionId)).get()
    if (!section) { return { error: 'Source section not found', status: 404 } }
    if (sourceDocId !== null && section.docId !== sourceDocId) { return { error: 'sourceSectionId is not a section of sourceDocId', status: 400 } }
    return { sourceDocId: section.docId, sourceSectionId }
  }
  if (sourceDocId !== null && !db.select({ id: sourceDocs.id }).from(sourceDocs).where(eq(sourceDocs.id, sourceDocId)).get()) {
    return { error: 'Source not found', status: 404 }
  }
  return { sourceDocId, sourceSectionId: null }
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
