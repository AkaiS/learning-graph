import { and, eq, inArray, isNull, ne, notExists, or } from 'drizzle-orm'
import { db } from './db.ts'
import { challenges, edges, judgments, mastery, noteNodes, nodes, notes } from './schema.ts'

const targets = (table: typeof judgments | typeof mastery | typeof challenges, kind: string, ids: Array<string>) =>
  and(eq(table.targetKind, kind), inArray(table.targetId, ids))

/**
 * Deletes a Concept Node with its edges and practice rows. A Note written only on this node
 * goes with it. A Note on a Web Source, or still linked to another Concept Node, only loses
 * this link and keeps its judgments.
 */
export function deleteNode(id: string) {
  db.transaction((tx) => {
    const edgeIds = tx
      .select({ id: edges.id })
      .from(edges)
      .where(or(eq(edges.sourceId, id), eq(edges.targetId, id)))
      .all()
      .map((r) => r.id)
    const otherLink = tx
      .select({ noteId: noteNodes.noteId })
      .from(noteNodes)
      .where(and(eq(noteNodes.noteId, notes.id), ne(noteNodes.nodeId, id)))
    const noteIds = tx
      .select({ id: notes.id })
      .from(notes)
      .innerJoin(noteNodes, and(eq(noteNodes.noteId, notes.id), eq(noteNodes.nodeId, id)))
      .where(and(isNull(notes.webSourceId), notExists(otherLink)))
      .all()
      .map((r) => r.id)

    tx.delete(judgments).where(or(targets(judgments, 'edge', edgeIds), targets(judgments, 'note', noteIds))).run()
    if (noteIds.length > 0) { tx.delete(notes).where(inArray(notes.id, noteIds)).run() }
    for (const table of [mastery, challenges]) {
      tx.delete(table).where(or(targets(table, 'node', [id]), targets(table, 'edge', edgeIds))).run()
    }
    tx.delete(nodes).where(eq(nodes.id, id)).run()
  })
}
