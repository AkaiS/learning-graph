import { and, eq, inArray, or } from 'drizzle-orm'
import { db } from './db.ts'
import { challenges, edges, judgments, mastery, nodes, notes } from './schema.ts'

const targets = (table: typeof judgments | typeof mastery | typeof challenges, kind: string, ids: Array<string>) =>
  and(eq(table.targetKind, kind), inArray(table.targetId, ids))

// judgments, mastery and challenges point at a node, edge or note by (target_kind, target_id)
// with no foreign key, so the cascade from nodes to edges and notes does not reach them.
export function deleteNode(id: string) {
  db.transaction((tx) => {
    const edgeIds = tx
      .select({ id: edges.id })
      .from(edges)
      .where(or(eq(edges.sourceId, id), eq(edges.targetId, id)))
      .all()
      .map((r) => r.id)
    const noteIds = tx.select({ id: notes.id }).from(notes).where(eq(notes.nodeId, id)).all().map((r) => r.id)

    tx.delete(judgments).where(or(targets(judgments, 'edge', edgeIds), targets(judgments, 'note', noteIds))).run()
    for (const table of [mastery, challenges]) {
      tx.delete(table).where(or(targets(table, 'node', [id]), targets(table, 'edge', edgeIds))).run()
    }
    tx.delete(nodes).where(eq(nodes.id, id)).run()
  })
}
