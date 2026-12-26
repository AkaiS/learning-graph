import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import type { Judgment, NodeEntry, QuestionAnswer, WebSourceRef } from '../shared/types.ts'
import { db } from './db.ts'
import { judgeAgainst } from './judge.ts'
import type { Source } from './judge.ts'
import { edges, judgments, noteNodes, nodes, notes, webSources } from './schema.ts'
import type { questions } from './schema.ts'
import { invalidateCoverage, prefetchUnderstandingCheck } from './sourceClaims.ts'

export type TargetKind = 'note' | 'edge'
type NoteRow = Pick<typeof notes.$inferSelect, 'id' | 'webSourceId' | 'text' | 'createdAt'>

const now = () => new Date().toISOString()

export function latestJudgment(kind: TargetKind, targetId: string): Judgment | null {
  const row = db
    .select()
    .from(judgments)
    .where(and(eq(judgments.targetKind, kind), eq(judgments.targetId, targetId)))
    .orderBy(desc(judgments.createdAt))
    .get()
  if (!row) { return null }
  const unchecked = row.sources.filter((s) => s.unchecked !== undefined).map((s) => s.title)
  const judgment: Judgment = {
    id: row.id,
    verdict: row.verdict,
    sourcePassages: row.sourcePassages,
    claim: row.claim,
    createdAt: row.createdAt,
  }
  if (unchecked.length > 0) { judgment.uncheckedSources = unchecked }
  return judgment
}

export function deleteJudgments(kind: TargetKind, targetIds: Array<string>) {
  if (targetIds.length === 0) { return }
  db.delete(judgments)
    .where(and(eq(judgments.targetKind, kind), inArray(judgments.targetId, targetIds)))
    .run()
}

/** The Note or edge was deleted while its judgment ran. Routes answer 404. */
export class JudgmentTargetGoneError extends Error {}

function targetExists(kind: TargetKind, targetId: string): boolean {
  const table = kind === 'note' ? notes : edges
  return !!db.select({ id: table.id }).from(table).where(eq(table.id, targetId)).get()
}

export async function runJudge(
  kind: TargetKind,
  targetId: string,
  claim: string,
  context: string,
  sources: Array<Source>,
  judge: typeof judgeAgainst = judgeAgainst,
) {
  const result = await judge(claim, context, sources)
  db.transaction(() => {
    if (!targetExists(kind, targetId)) { throw new JudgmentTargetGoneError(`The ${kind} was deleted while it was being checked`) }
    db.insert(judgments)
      .values({
        id: randomUUID(),
        targetKind: kind,
        targetId,
        claim,
        verdict: result.verdict,
        sourcePassages: result.sourcePassages,
        sources: result.sources,
        model: result.model,
        createdAt: now(),
      })
      .run()
  })
  return latestJudgment(kind, targetId)
}

/** Each note's linked Concept Node ids, oldest link first. */
export function linkedNodeIds(noteIds: Array<string>): Map<string, Array<string>> {
  const out = new Map<string, Array<string>>(noteIds.map((id) => [id, []]))
  if (noteIds.length === 0) { return out }
  const rows = db
    .select({ noteId: noteNodes.noteId, nodeId: noteNodes.nodeId })
    .from(noteNodes)
    .where(inArray(noteNodes.noteId, noteIds))
    .orderBy(asc(noteNodes.linkedAt), asc(noteNodes.nodeId))
    .all()
  for (const r of rows) { out.get(r.noteId)?.push(r.nodeId) }
  return out
}

export function toNoteEntries(rows: Array<NoteRow>): Array<NodeEntry> {
  const links = linkedNodeIds(rows.map((r) => r.id))
  const sourceIds = [...new Set(rows.flatMap((r) => (r.webSourceId ? [r.webSourceId] : [])))]
  const refs = new Map<string, WebSourceRef>(
    sourceIds.length === 0
      ? []
      : db
          .select({ id: webSources.id, title: webSources.title, siteName: webSources.siteName })
          .from(webSources)
          .where(inArray(webSources.id, sourceIds))
          .all()
          .map((s) => [s.id, s]),
  )
  return rows.map((row) => {
    const nodeIds = links.get(row.id) ?? []
    return {
      id: row.id,
      nodeId: nodeIds[0] ?? null,
      nodeIds,
      webSource: row.webSourceId ? (refs.get(row.webSourceId) ?? null) : null,
      text: row.text,
      judgment: latestJudgment('note', row.id),
      answer: null,
      createdAt: row.createdAt,
    }
  })
}

export function toNoteEntry(row: NoteRow): NodeEntry {
  return toNoteEntries([row])[0]
}

export function toQuestionEntry(row: typeof questions.$inferSelect): NodeEntry {
  const answer: QuestionAnswer | null = row.answeredAt
    ? { text: row.answer, sourcePassages: row.answerSourcePassages ?? [], answeredAt: row.answeredAt }
    : null
  return {
    id: row.id,
    nodeId: row.nodeId,
    nodeIds: [row.nodeId],
    webSource: null,
    text: row.text,
    judgment: null,
    answer,
    createdAt: row.createdAt,
  }
}

/** The Notes linked to one Concept Node, oldest first. */
export function nodeNotes(nodeId: string): Array<NoteRow> {
  return db
    .select({ id: notes.id, webSourceId: notes.webSourceId, text: notes.text, createdAt: notes.createdAt })
    .from(noteNodes)
    .innerJoin(notes, eq(notes.id, noteNodes.noteId))
    .where(eq(noteNodes.nodeId, nodeId))
    .orderBy(asc(notes.createdAt))
    .all()
}

export function nodeHasNotes(nodeId: string): boolean {
  return !!db.select({ noteId: noteNodes.noteId }).from(noteNodes).where(eq(noteNodes.nodeId, nodeId)).get()
}

/** A Note joined this Concept Node: its coverage is stale, so recheck it in the background. */
export function noteJoinedNode(nodeId: string, domainId: string | null) {
  invalidateCoverage(nodeId)
  prefetchUnderstandingCheck(nodeId, domainId)
}

/** A Note left this Concept Node: drop cached coverage, and the last Understanding Check once no Note remains. */
export function noteLeftNode(nodeId: string) {
  invalidateCoverage(nodeId)
  if (!nodeHasNotes(nodeId)) {
    db.update(nodes).set({ lastUnderstandingCheck: null }).where(eq(nodes.id, nodeId)).run()
  }
}
