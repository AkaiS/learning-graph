import { randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import type {
  Challenge,
  ChallengeMode,
  JudgedPassage,
  Mastery,
  MasteryStage,
  NodeStatus,
  Practice,
  PracticeItem,
  PracticeTargetKind,
  Verdict,
} from '../shared/types.ts'
import { errorMessage } from '../shared/errorMessage.ts'
import { isAbortError } from './agentLimiter.ts'
import { displayTitle } from './articleLinks.ts'
import { gradeAnswer, writeChallenge } from './challenge.ts'
import type { ChallengeSubject } from './challenge.ts'
import { db } from './db.ts'
import { prerequisiteDepth } from './prerequisite.ts'
import { articleOpens, challenges, edges, explanations, judgments, mastery, nodes } from './schema.ts'
import { nodeArticle } from './sources.ts'

// Passing MODES[i] reaches STAGES[i + 1].
const STAGES: Array<MasteryStage> = ['untested', 'recalled', 'articulated', 'applied']
const MODES: Array<ChallengeMode> = ['recall', 'articulate', 'apply']
// Days until the next review, by how many days in a row the stage has passed.
const INTERVALS = [1, 3, 7, 21]
const DAY_MS = 24 * 60 * 60 * 1000
// Two passes closer together than this count as the same day.
const SAME_DAY_MS = 20 * 60 * 60 * 1000

const MODE_LABEL: Record<ChallengeMode, string> = {
  recall: 'Recall',
  articulate: 'Explain without key words',
  apply: 'What-if',
}

type MasteryRow = typeof mastery.$inferSelect

function toMastery(row: MasteryRow): Mastery {
  return { stage: row.stage, held: row.streak >= 2, dueAt: row.dueAt }
}

// The challenge to offer next, and whether it is a due review.
//   No row: recall.
//   Review date passed: the current stage's mode again (after a failure, the stage it dropped to).
//   Stage held (passed on two days): the next stage's mode, available now.
//   Otherwise: nothing until the review date.
export function nextChallenge(row: MasteryRow | undefined, now = new Date()): { mode: ChallengeMode; due: boolean } | null {
  if (!row) { return { mode: 'recall', due: false } }
  const i = STAGES.indexOf(row.stage)
  const due = new Date(row.dueAt) <= now
  if (i === 0) { return { mode: 'recall', due } }
  if (due) { return { mode: MODES[i - 1], due: true } }
  if (row.streak >= 2 && i < STAGES.length - 1) { return { mode: MODES[i], due: false } }
  return null
}

// The mastery row after a challenge.
//   Pass of a higher stage: move up, review in 1 day.
//   Pass of the current stage: on a new day the streak grows and the review interval lengthens.
//   Fail: drop to the stage below the one tested, review now.
export function applyResult(
  row: MasteryRow | undefined,
  kind: PracticeTargetKind,
  id: string,
  mode: ChallengeMode,
  passed: boolean,
  now = new Date(),
): MasteryRow {
  const target = MODES.indexOf(mode) + 1
  const current = row ? STAGES.indexOf(row.stage) : 0
  const base: MasteryRow = row ?? {
    targetKind: kind,
    targetId: id,
    stage: 'untested',
    streak: 0,
    intervalDays: 1,
    lastPassedAt: null,
    dueAt: now.toISOString(),
  }
  if (!passed) {
    return { ...base, stage: STAGES[Math.min(current, target - 1)], streak: 0, intervalDays: 1, dueAt: now.toISOString() }
  }
  let { streak, intervalDays } = base
  let stage = base.stage
  if (target > current) {
    stage = STAGES[target]
    streak = 1
    intervalDays = INTERVALS[0]
  } else if (target === current) {
    const sameDay = base.lastPassedAt !== null && now.getTime() - new Date(base.lastPassedAt).getTime() < SAME_DAY_MS
    streak = sameDay ? Math.max(streak, 1) : streak + 1
    intervalDays = INTERVALS[Math.min(streak - 1, INTERVALS.length - 1)]
  }
  return {
    ...base,
    stage,
    streak,
    intervalDays,
    lastPassedAt: now.toISOString(),
    dueAt: new Date(now.getTime() + intervalDays * DAY_MS).toISOString(),
  }
}

// Latest verdict for every judged explanation and edge, keyed "explanation:id" / "edge:id".
function latestVerdicts(): Map<string, { verdict: Verdict; passages: Array<JudgedPassage> }> {
  const out = new Map<string, { verdict: Verdict; passages: Array<JudgedPassage> }>()
  for (const j of db.select().from(judgments).orderBy(asc(judgments.createdAt)).all()) {
    out.set(`${j.targetKind}:${j.targetId}`, { verdict: j.verdict, passages: j.passages })
  }
  return out
}

function masteryRows(): Map<string, MasteryRow> {
  return new Map(db.select().from(mastery).all().map((m) => [`${m.targetKind}:${m.targetId}`, m]))
}

function buildPractice(now = new Date()): Practice {
  const allNodes = db.select().from(nodes).all()
  const allEdges = db.select().from(edges).where(eq(edges.dismissed, false)).all()
  const allExplanations = db.select().from(explanations).all()
  const verdicts = latestVerdicts()
  const rows = masteryRows()
  const opened = new Set(db.select().from(articleOpens).all().map((o) => o.title))
  const term = new Map(allNodes.map((n) => [n.id, n.term]))

  const explanationsOf = new Map<string, typeof allExplanations>()
  for (const e of allExplanations) { explanationsOf.set(e.nodeId, [...(explanationsOf.get(e.nodeId) ?? []), e]) }
  const isCorrect = (key: string) => verdicts.get(key)?.verdict === 'correct'
  // The user has worked on a node if they wrote about it or opened its article.
  const worked = (n: (typeof allNodes)[number]) =>
    (explanationsOf.get(n.id)?.length ?? 0) > 0 || (!!n.articleTitle && opened.has(displayTitle(n.articleTitle)))

  const due: Array<PracticeItem> = []
  const ready: Array<PracticeItem> = []
  const defineEdge: Array<PracticeItem> = []
  const deepen: Array<PracticeItem> = []
  const revise: Array<PracticeItem> = []

  // Puts a challengeable item in due or ready. Returns false when it has no mastery row and is not ready yet.
  const offer = (kind: PracticeTargetKind, id: string, title: string, readyWithoutRow: boolean) => {
    const row = rows.get(`${kind}:${id}`)
    if (!row && !readyWithoutRow) { return false }
    const next = nextChallenge(row, now)
    if (next) {
      const item = { kind: next.due ? 'due' : 'ready', targetKind: kind, targetId: id, title, mode: next.mode } as const
      if (next.due) { due.push({ ...item, detail: `${MODE_LABEL[next.mode]} · review due` }) }
      else { ready.push({ ...item, detail: `${MODE_LABEL[next.mode]} challenge` }) }
    }
    return true
  }

  const nodeStatus: Record<string, NodeStatus> = {}
  for (const n of allNodes) {
    const own = explanationsOf.get(n.id) ?? []
    const hasGaps = !!(n.lastGapCheck && n.lastGapCheck.gaps?.length > 0)
    nodeStatus[n.id] = n.understandingClaimedAt
      ? 'claimed'
      : hasGaps
        ? 'needs_work'
        : own.length === 0
          ? 'unexplained'
          : 'explained'
    // Challenges need at least one explanation and an understanding claim, every time:
    // a failed challenge clears the claim, so the node waits until it is claimed again.
    // Explanation verdicts are feedback only; they do not count here.
    if (own.length > 0 && n.understandingClaimedAt && offer('node', n.id, n.term, true)) { continue }
    if (!worked(n)) { continue }
    const detail =
      own.length === 0
        ? 'You opened its article but haven’t written an explanation yet'
        : rows.has(`node:${n.id}`)
          ? 'Your last challenge failed. Revise your explanations, then claim you understand it again'
          : 'Write one explanation that ties the others together, then claim you understand it'
    deepen.push({ kind: 'deepen_node', targetKind: 'node', targetId: n.id, title: n.term, detail, mode: null })
  }

  const byId = new Map(allNodes.map((n) => [n.id, n]))
  for (const e of allEdges) {
    const title = `${term.get(e.sourceId)} → ${term.get(e.targetId)}`
    if (!e.description) {
      // Only pairs the user has written about on both sides; opened-only nodes are nudged under deepen_node.
      const wrote = (nodeId: string) => (explanationsOf.get(nodeId)?.length ?? 0) > 0
      if (byId.has(e.sourceId) && byId.has(e.targetId) && wrote(e.sourceId) && wrote(e.targetId)) {
        defineEdge.push({
          kind: 'define_edge',
          targetKind: 'edge',
          targetId: e.id,
          title,
          detail: 'You’ve written about both. How are they related?',
          mode: null,
        })
      }
      continue
    }
    if (offer('edge', e.id, title, isCorrect(`edge:${e.id}`))) { continue }
    const verdict = verdicts.get(`edge:${e.id}`)?.verdict
    const detail = verdict
      ? `Your definition is ${verdict === 'not_addressed' ? 'not covered by the sources' : verdict.replace('_', ' ')}`
      : 'Your definition hasn’t been checked yet'
    revise.push({ kind: 'revise_edge', targetKind: 'edge', targetId: e.id, title, detail, mode: null })
  }

  // Least reliant first: by prerequisite depth (an edge takes its deeper end), then by title.
  const depth = prerequisiteDepth()
  const edgeEnds = new Map(allEdges.map((e) => [e.id, [e.sourceId, e.targetId]]))
  const depthOf = (i: PracticeItem) =>
    i.targetKind === 'node'
      ? (depth.get(i.targetId) ?? 0)
      : Math.max(...(edgeEnds.get(i.targetId) ?? []).map((id) => depth.get(id) ?? 0))
  const byDepth = (a: PracticeItem, b: PracticeItem) => depthOf(a) - depthOf(b) || a.title.localeCompare(b.title)
  const dueAt = (i: PracticeItem) => rows.get(`${i.targetKind}:${i.targetId}`)?.dueAt ?? ''
  due.sort((a, b) => dueAt(a).localeCompare(dueAt(b)))
  return {
    items: [due, defineEdge.sort(byDepth), deepen.sort(byDepth), revise.sort(byDepth), ready.sort(byDepth)].flat(),
    mastery: Object.fromEntries([...rows.values()].map((r) => [r.targetId, toMastery(r)])),
    nodeStatus,
  }
}

// The node or edge a challenge is about, with the user's notes and the articles to check against.
async function loadSubject(kind: PracticeTargetKind, id: string): Promise<ChallengeSubject | string> {
  const verdicts = latestVerdicts()
  const pastSources = db
    .select({ sourcePassage: challenges.sourcePassage })
    .from(challenges)
    .where(and(eq(challenges.targetKind, kind), eq(challenges.targetId, id)))
    .all()
    .map((c) => c.sourcePassage?.quote)
    .filter((q): q is string => !!q)

  if (kind === 'node') {
    const node = db.select().from(nodes).where(eq(nodes.id, id)).get()
    if (!node) { return 'Node not found' }
    const own = db.select().from(explanations).where(eq(explanations.nodeId, id)).all()
    if (own.length === 0) { return 'Write an explanation for this node before practicing it' }
    const article = await nodeArticle(node)
    return {
      label: node.term,
      pair: null,
      notes: own.map((e) => e.text),
      usedQuotes: [
        ...own.map((e) => e.anchorQuote).filter((q): q is string => !!q),
        ...own.flatMap((e) => verdicts.get(`explanation:${e.id}`)?.passages.map((p) => p.quote) ?? []),
        ...pastSources,
      ],
      articleTitles: unique([article, ...own.map((e) => e.anchorArticleTitle)]),
    }
  }

  const edge = db.select().from(edges).where(eq(edges.id, id)).get()
  if (!edge) { return 'Edge not found' }
  if (!edge.description) { return 'Define this edge before practicing it' }
  const source = db.select().from(nodes).where(eq(nodes.id, edge.sourceId)).get()
  const target = db.select().from(nodes).where(eq(nodes.id, edge.targetId)).get()
  if (!source || !target) { return 'Edge endpoint not found' }
  return {
    label: `${source.term} → ${target.term}`,
    pair: [source.term, target.term],
    notes: [edge.description],
    usedQuotes: [
      ...(edge.evidenceQuote ? [edge.evidenceQuote] : []),
      ...(verdicts.get(`edge:${id}`)?.passages.map((p) => p.quote) ?? []),
      ...pastSources,
    ],
    articleTitles: unique([await nodeArticle(source), await nodeArticle(target), edge.evidenceArticle]),
  }
}

function unique(titles: Array<string | null>): Array<string> {
  return [...new Set(titles.filter((t): t is string => !!t))]
}

function toChallenge(row: typeof challenges.$inferSelect): Challenge {
  return {
    id: row.id,
    targetKind: row.targetKind,
    targetId: row.targetId,
    mode: row.mode,
    prompt: row.prompt,
    bannedWords: row.bannedWords,
    result:
      row.answer !== null && row.verdict !== null
        ? {
            answer: row.answer,
            verdict: row.verdict,
            passages: row.passages ?? [],
            usedBannedWords: row.usedBannedWords ?? [],
            passed: !!row.passed,
            // Shown only after answering: it gives the answer away.
            sourcePassage: row.sourcePassage ?? null,
            stageBefore: row.stageBefore ?? 'untested',
            stageAfter: row.stageAfter ?? 'untested',
            dueAt: masteryRows().get(`${row.targetKind}:${row.targetId}`)?.dueAt ?? null,
          }
        : null,
    createdAt: row.createdAt,
  }
}

export const practiceRoutes = new Hono()

practiceRoutes.get('/practice', (c) => c.json(buildPractice()))

// Start the next challenge for a node or edge. An unanswered challenge of the
// same mode from the last day is returned again instead of writing a new one.
practiceRoutes.post('/challenges', async (c) => {
  const body = await c.req.json<{ targetKind?: PracticeTargetKind; targetId?: string }>()
  if ((body.targetKind !== 'node' && body.targetKind !== 'edge') || !body.targetId) {
    return c.json({ error: 'targetKind and targetId are required' }, 400)
  }
  const { targetKind, targetId } = body
  const next = nextChallenge(masteryRows().get(`${targetKind}:${targetId}`))
  if (!next) { return c.json({ error: 'Nothing to practice here until the next review date' }, 400) }

  const since = new Date(Date.now() - DAY_MS).toISOString()
  const open = db
    .select()
    .from(challenges)
    .where(and(eq(challenges.targetKind, targetKind), eq(challenges.targetId, targetId), eq(challenges.mode, next.mode)))
    .all()
    .find((r) => r.answer === null && r.createdAt >= since)
  if (open) { return c.json(toChallenge(open)) }

  const subject = await loadSubject(targetKind, targetId)
  if (typeof subject === 'string') { return c.json({ error: subject }, 400) }
  try {
    const written = await writeChallenge(next.mode, subject, c.req.raw.signal)
    const row = db
      .insert(challenges)
      .values({
        id: randomUUID(),
        targetKind,
        targetId,
        mode: next.mode,
        prompt: written.prompt,
        bannedWords: written.bannedWords,
        sourcePassage: written.sourcePassage,
        createdAt: new Date().toISOString(),
      })
      .returning()
      .get()
    return c.json(toChallenge(row), 201)
  } catch (error) {
    if (isAbortError(error)) {
      return new Response(JSON.stringify({ error: errorMessage(error) }), {
        status: 499,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return c.json({ error: errorMessage(error) }, 502)
  }
})

practiceRoutes.post('/challenges/:id/answer', async (c) => {
  const row = db.select().from(challenges).where(eq(challenges.id, c.req.param('id'))).get()
  if (!row) { return c.json({ error: 'not found' }, 404) }
  if (row.answer !== null) { return c.json({ error: 'This challenge was already answered' }, 409) }
  const { answer: raw } = await c.req.json<{ answer?: string }>()
  const answer = raw?.trim()
  if (!answer) { return c.json({ error: 'answer is required' }, 400) }

  const kind = row.targetKind
  const subject = await loadSubject(kind, row.targetId)
  if (typeof subject === 'string') { return c.json({ error: subject }, 400) }
  try {
    const mode = row.mode
    const grade = await gradeAnswer(mode, row.prompt, row.bannedWords, answer, subject)
    const before = masteryRows().get(`${kind}:${row.targetId}`)
    const after = applyResult(before, kind, row.targetId, mode, grade.passed)
    db.insert(mastery)
      .values(after)
      .onConflictDoUpdate({ target: [mastery.targetKind, mastery.targetId], set: after })
      .run()
    // A failed challenge ends the understanding claim. The mastery row stays, so the node is still offered its review.
    if (kind === 'node' && !grade.passed) {
      db.update(nodes).set({ understandingClaimedAt: null }).where(eq(nodes.id, row.targetId)).run()
    }
    const updated = db
      .update(challenges)
      .set({
        answer,
        verdict: grade.verdict,
        passages: grade.passages,
        usedBannedWords: grade.usedBannedWords,
        passed: grade.passed,
        stageBefore: before?.stage ?? 'untested',
        stageAfter: after.stage,
        answeredAt: new Date().toISOString(),
      })
      .where(eq(challenges.id, row.id))
      .returning()
      .get()
    return c.json(toChallenge(updated))
  } catch (error) {
    return c.json({ error: errorMessage(error) }, 502)
  }
})
