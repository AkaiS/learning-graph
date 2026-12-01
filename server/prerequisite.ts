// Prerequisite edges: "A is a prerequisite of B". Plan: docs/plans/prerequisite-edges.md.
// suggestPrerequisites() runs Steps 2–7: reference counts and definition sentences
// pick candidate pairs, the agent judges up to JUDGE_LIMIT of them, then cycles are
// broken and edges implied by a longer path are marked 'implied'.

import { randomUUID } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { warning } from '@pydantic/logfire-node'
import { errorMessage } from '../shared/errorMessage.ts'
import type { JudgedPassage, Prerequisite } from '../shared/types.ts'
import { createAbortError, isAbortError } from './agentLimiter.ts'
import { displayTitle, linkStats } from './articleLinks.ts'
import { articleParagraphs } from './articleText.ts'
import { db } from './db.ts'
import { nodeDomains, shareDomain } from './domains.ts'
import { askAgent, JUDGE_MODEL, loadSources, locatePassage, renderSource } from './judge.ts'
import { edges, nodes, prerequisites } from './schema.ts'
import { getArticle, resolveRedirects } from './wikipedia.ts'

const JUDGE_LIMIT = 20
const JUDGE_CONCURRENCY = 3

type Row = typeof prerequisites.$inferSelect
type NodeRow = typeof nodes.$inferSelect
// A node with a linked article; only these are compared.
type LinkedNode = NodeRow & { articleTitle: string }

// What one node's article says about the other nodes.
interface ArticleFacts {
  node: LinkedNode
  title: string
  revision: number | null
  // Display title (after redirect resolution) -> link count.
  links: Map<string, number>
  // Display title -> lead sentence that links it.
  leadLinks: Map<string, string>
  leadSentences: Array<string>
  // Body text, lowercased, for counting mentions.
  text: string
  // Multi-word names of this node, lowercased (Step 2).
  terms: Array<string>
}

// The two directions' signals for an unordered pair.
interface PairSignals {
  a: ArticleFacts
  b: ArticleFacts
  // References to a in b's article (a is upstream of b), and the reverse.
  refsBToA: number
  refsAToB: number
  // b's lead sentence that mentions a, and the reverse.
  defBToA: string | null
  defAToB: string | null
}

type SuggestResult = { judged: number; rows: Array<Prerequisite> }
let current: Promise<SuggestResult> | null = null
let next: Promise<SuggestResult> | null = null
const inflightPairControllers = new Map<string, { controller: AbortController; preId: string; depId: string }>()

export function cancelNodePrerequisites(nodeId: string): void {
  for (const [id, entry] of inflightPairControllers.entries()) {
    if (entry.preId === nodeId || entry.depId === nodeId) {
      inflightPairControllers.delete(id)
      if (!entry.controller.signal.aborted) { entry.controller.abort('Node deleted') }
    }
  }
}

// One run at a time. A request during a run gets a single follow-up run, shared by
// every request that arrives before it starts, so a burst of new articles costs
// at most one extra run.
export function schedulePrerequisites(): Promise<SuggestResult> {
  if (!current) {
    current = suggestPrerequisites().finally(() => {
      current = null
    })
    return current
  }
  next ??= current
    .catch(() => undefined)
    .then(() => {
      next = null
      return schedulePrerequisites()
    })
  return next
}

// only: judge just these row ids (for re-checking specific pairs from a script).
export async function suggestPrerequisites(judgeLimit = JUDGE_LIMIT, only?: Array<string>): Promise<SuggestResult> {
  const facts = await loadFacts()
  const domainsOf = nodeDomains()
  const pairs = new Map<string, PairSignals>()
  for (let i = 0; i < facts.length; i++) {
    for (let j = i + 1; j < facts.length; j++) {
      // Only nodes that share a domain are compared (a node in no domain is compared with all).
      if (!shareDomain(domainsOf, facts[i].node.id, facts[j].node.id)) { continue }
      const s = signals(facts[i], facts[j], facts)
      pairs.set(pairKey(s.a.node.id, s.b.node.id), s)
    }
  }

  // Step 5: candidates.
  const existing = new Map(
    db
      .select()
      .from(prerequisites)
      .all()
      .map((r) => [r.pairKey, r]),
  )
  for (const [key, s] of pairs) {
    const row = existing.get(key)
    if (row?.userLabel) { continue }
    const dir = candidateDirection(s)
    if (!dir) {
      if (row?.status === 'candidate') { db.delete(prerequisites).where(eq(prerequisites.id, row.id)).run() }
      continue
    }
    if (row && row.status !== 'candidate') {
      // Judged: keep the judged direction, refresh the counts in that direction.
      db.update(prerequisites)
        .set({ ...directed(s, row.prerequisiteId), signal: row.signal })
        .where(eq(prerequisites.id, row.id))
        .run()
      continue
    }
    const values = directed(s, dir)
    if (row) { db.update(prerequisites).set(values).where(eq(prerequisites.id, row.id)).run() }
    else {
      db.insert(prerequisites)
        .values({ id: randomUUID(), pairKey: key, status: 'candidate', createdAt: new Date().toISOString(), ...values })
        .run()
    }
  }

  // Step 6: judge, highest confidence first. A pair is skipped when it was judged
  // against the articles' current revisions.
  const revisions = new Map(facts.map((f) => [f.title, f.revision]))
  const queue = db
    .select()
    .from(prerequisites)
    .all()
    .filter((r) => !r.userLabel && r.status !== 'dismissed' && pairs.has(r.pairKey))
    .filter((r) => (only ? only.includes(r.id) : !judgedAgainst(r, revisions)))
    .sort((x, y) => confidence(y) - confidence(x))
    .slice(0, judgeLimit)
  let judged = 0
  await inBatches(queue, JUDGE_CONCURRENCY, async (row) => {
    try {
      const pair = pairs.get(row.pairKey)
      if (!pair) { return }
      const outcome = await judgePrerequisite(row, pair)
      const { changes } = db
        .update(prerequisites)
        .set(outcome)
        .where(and(eq(prerequisites.id, row.id), isNull(prerequisites.userLabel)))
        .run()
      if (changes > 0) { judged++ }
    } catch (error) {
      if (isAbortError(error)) { return }
      warning('prerequisite judge failed for {pairKey}: {error}', { pairKey: row.pairKey, error: errorMessage(error) })
    }
  })

  settleGraph()
  return { judged, rows: listPrerequisites() }
}

export function listPrerequisites(): Array<Prerequisite> {
  const terms = new Map(
    db
      .select()
      .from(nodes)
      .all()
      .map((n) => [n.id, n.term]),
  )
  return db
    .select()
    .from(prerequisites)
    .all()
    .map((r) => ({
      id: r.id,
      prerequisiteId: r.prerequisiteId,
      dependentId: r.dependentId,
      prerequisiteTerm: terms.get(r.prerequisiteId) ?? '',
      dependentTerm: terms.get(r.dependentId) ?? '',
      refsBToA: r.refsBToA,
      refsAToB: r.refsAToB,
      definitionQuote: r.definitionQuote,
      verdict: r.verdict,
      passages: r.passages ?? [],
      status: r.status,
      userLabel: r.userLabel,
      judgedAt: r.judgedAt,
    }))
}

// The user disagrees: 'dismiss' hides the row for good, 'flip' reverses it.
export function labelPrerequisite(id: string, action: 'dismiss' | 'flip'): boolean {
  const row = db.select().from(prerequisites).where(eq(prerequisites.id, id)).get()
  if (!row) { return false }
  const inflight = inflightPairControllers.get(id)
  if (inflight) {
    inflightPairControllers.delete(id)
    if (!inflight.controller.signal.aborted) { inflight.controller.abort(`Prerequisite ${action}ed`) }
  }
  const set: Partial<Row> =
    action === 'dismiss'
      ? { status: 'dismissed', userLabel: 'dismissed' }
      : {
          prerequisiteId: row.dependentId,
          dependentId: row.prerequisiteId,
          refsBToA: row.refsAToB,
          refsAToB: row.refsBToA,
          definitionQuote: null,
          status: 'confirmed',
          userLabel: 'flipped',
        }
  db.update(prerequisites).set(set).where(eq(prerequisites.id, id)).run()
  settleGraph()
  return true
}

// Length of the longest chain of confirmed prerequisites above each node. Nodes
// with no confirmed prerequisite are absent (depth 0). settleGraph keeps the
// confirmed edges acyclic, so the walk ends.
export function prerequisiteDepth(): Map<string, number> {
  const confirmed = db.select().from(prerequisites).where(eq(prerequisites.status, 'confirmed')).all()
  const parents = new Map<string, Array<string>>()
  for (const r of confirmed) { parents.set(r.dependentId, [...(parents.get(r.dependentId) ?? []), r.prerequisiteId]) }
  const depth = new Map<string, number>()
  const visit = (id: string, path: Set<string>): number => {
    const known = depth.get(id)
    if (known !== undefined) { return known }
    if (path.has(id)) { return 0 }
    path.add(id)
    const d = Math.max(0, ...(parents.get(id) ?? []).map((p) => visit(p, path) + 1))
    path.delete(id)
    depth.set(id, d)
    return d
  }
  for (const id of parents.keys()) { visit(id, new Set()) }
  return depth
}

// ---- Step 2: facts per article ----

async function loadFacts(): Promise<Array<ArticleFacts>> {
  const out: Array<ArticleFacts> = []
  for (const row of db.select().from(nodes).all()) {
    const { articleTitle } = row
    if (!articleTitle) { continue }
    const node: LinkedNode = { ...row, articleTitle }
    let article
    try {
      article = await getArticle(articleTitle)
    } catch {
      continue
    }
    if (!article) { continue }
    const stats = linkStats(article.html)
    let resolved = new Map<string, string>()
    try {
      resolved = await resolveRedirects([...stats.counts].flatMap(([t, v]) => (v.redirect ? [t] : [])))
    } catch {
      /* lookup unavailable; redirect links count under their redirect title this pass */
    }
    const canonical = (t: string) => resolved.get(t) ?? t
    const links = new Map<string, number>()
    for (const [t, v] of stats.counts) { links.set(canonical(t), (links.get(canonical(t)) ?? 0) + v.count) }
    const leadLinks = new Map<string, string>()
    for (const [t, sentence] of stats.leadTargets) {
      if (!leadLinks.has(canonical(t))) { leadLinks.set(canonical(t), sentence) }
    }
    out.push({
      node,
      title: displayTitle(article.title),
      revision: article.revision,
      links,
      leadLinks,
      leadSentences: stats.leadSentences,
      text: articleParagraphs(article.html)
        .map((p) => p.text)
        .join('\n')
        .toLowerCase(),
      terms: mentionTerms(node, article.title),
    })
  }
  return out
}

// Multi-word names only: "Work (physics)" gives nothing, "Electric potential" gives
// "electric potential". Single words like "work" or "current" are ordinary English.
function mentionTerms(node: NodeRow, articleTitle: string): Array<string> {
  const names = [node.term, displayTitle(articleTitle)].map((n) =>
    n
      .replaceAll(/\s*\([^)]*\)\s*/g, ' ')
      .trim()
      .toLowerCase(),
  )
  return [...new Set(names)].filter((n) => n.split(/\s+/).length >= 2)
}

// Whole-phrase matches of `of`'s names in `in_`'s text. Longer node names that
// contain the phrase are masked first, so "electric potential energy" does not
// count as a mention of "electric potential".
function mentions(of: ArticleFacts, in_: ArticleFacts, all: Array<ArticleFacts>): number {
  let total = 0
  for (const term of of.terms) {
    let text = in_.text
    for (const other of all) {
      for (const longer of other.terms) {
        if (longer !== term && longer.includes(term)) { text = text.replace(phrase(longer), ' ') }
      }
    }
    total += text.match(phrase(term))?.length ?? 0
  }
  return total
}

function phrase(term: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${term.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}(?![\\p{L}\\p{N}])`, 'giu')
}

// ---- Steps 3–5: signals and candidates ----

function signals(a: ArticleFacts, b: ArticleFacts, all: Array<ArticleFacts>): PairSignals {
  return {
    a,
    b,
    refsBToA: Math.max(b.links.get(a.title) ?? 0, mentions(a, b, all)),
    refsAToB: Math.max(a.links.get(b.title) ?? 0, mentions(b, a, all)),
    defBToA: definition(a, b),
    defAToB: definition(b, a),
  }
}

// The lead sentence of `in_` that links or mentions `of`.
function definition(of: ArticleFacts, in_: ArticleFacts): string | null {
  const linked = in_.leadLinks.get(of.title)
  if (linked) { return linked }
  return in_.leadSentences.find((s) => of.terms.some((t) => phrase(t).test(s))) ?? null
}

// The prerequisite node's id when the pair is a candidate, else null.
function candidateDirection(s: PairSignals): string | null {
  const aFirst = s.a.node.id
  const bFirst = s.b.node.id
  if (s.defBToA && !s.defAToB) { return aFirst }
  if (s.defAToB && !s.defBToA) { return bFirst }
  if (s.defBToA && s.defAToB) { return s.refsAToB > s.refsBToA ? bFirst : aFirst }
  if (s.refsBToA >= 2 && s.refsBToA >= 3 * s.refsAToB) { return aFirst }
  if (s.refsAToB >= 2 && s.refsAToB >= 3 * s.refsBToA) { return bFirst }
  return null
}

// Row values for the pair pointing prerequisiteId -> the other node.
function directed(s: PairSignals, prerequisiteId: string) {
  const aFirst = prerequisiteId === s.a.node.id
  const refsBToA = aFirst ? s.refsBToA : s.refsAToB
  const refsAToB = aFirst ? s.refsAToB : s.refsBToA
  const definitionQuote = aFirst ? s.defBToA : s.defAToB
  const asymmetry = refsBToA >= 2 && refsBToA >= 3 * refsAToB
  const signal = definitionQuote ? (asymmetry ? 'both' : 'definition') : 'asymmetry'
  return {
    prerequisiteId,
    dependentId: aFirst ? s.b.node.id : s.a.node.id,
    refsBToA,
    refsAToB,
    definitionQuote,
    signal,
  }
}

function confidence(r: Pick<Row, 'definitionQuote' | 'refsBToA' | 'refsAToB'>): number {
  return (r.definitionQuote ? 1000 : 0) + r.refsBToA / (r.refsAToB + 1)
}

function pairKey(x: string, y: string): string {
  return [x, y].sort().join(':')
}

function judgedAgainst(r: Row, revisions: Map<string, number | null>): boolean {
  const { sources } = r
  return !!sources && sources.length > 0 && sources.every((s) => revisions.get(displayTitle(s.title)) === s.revision)
}

// ---- Step 6: the judge ----

const SYSTEM_PROMPT = `You decide whether one concept is a prerequisite of another, using two source articles.

The question is which concept a learner must understand first. A concept must come first when the other cannot be understood, at the level of its article's introduction, without it.

learn_first:
- "X": X must be understood before Y. Y's article relies on X; X does not rely on Y.
- "Y": Y must be understood before X. X's article relies on Y; Y does not rely on X.
- "together": each is usually taught through the other (for example, electric current and the flow of charge).
- "independent": neither is needed to understand the other.

Passages:
- Give 1 or 2 passages. Each copies text exactly, character for character, from a single paragraph, and names that paragraph's id (for example "mwCw").
- Prefer a passage where the dependent concept's article uses the prerequisite without explaining it.

You also get hints computed from the articles: how often each article refers to the other, and opening sentences that mention the other concept. A hint may come from the learner's own notes. Use the hints, but decide from the article text, and override the hints when the text disagrees.`

const SCHEMA = {
  type: 'object',
  properties: {
    learn_first: { type: 'string', enum: ['X', 'Y', 'together', 'independent'] },
    passages: {
      type: 'array',
      items: {
        type: 'object',
        properties: { paragraphId: { type: 'string' }, quote: { type: 'string' } },
        required: ['paragraphId', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['learn_first', 'passages'],
  additionalProperties: false,
}

interface RawVerdict {
  learn_first: 'X' | 'Y' | 'together' | 'independent'
  passages: Array<{ paragraphId: string; quote: string }>
}

// Returns the row update. The pair is judged twice. When the two verdicts disagree,
// the pair is recorded as learned together (verdict 'mutual'): an unstable direction
// is not shown as a prerequisite. When neither judgment has a passage found in the
// articles, the row stays a candidate; its sources are still stored, so it is not
// re-judged until an article changes.
async function judgePrerequisite(row: Row, s: PairSignals): Promise<Partial<Row>> {
  const controller = new AbortController()
  inflightPairControllers.set(row.id, { controller, preId: row.prerequisiteId, depId: row.dependentId })
  try {
    const pre = s.a.node.id === row.prerequisiteId ? s.a : s.b
    const dep = pre === s.a ? s.b : s.a
    const sources = await loadSources([pre.node.articleTitle, dep.node.articleTitle])
    if (controller.signal.aborted) { throw createAbortError(controller.signal.reason) }
    if (sources.length < 2) { throw new Error('Both articles are needed') }
    const runs = await Promise.all([
      judgeOnce(row, pre, dep, sources, controller.signal),
      judgeOnce(row, pre, dep, sources, controller.signal),
    ])
    const base = {
      sources: sources.map(({ title, revision }) => ({ title, revision })),
      model: JUDGE_MODEL,
      judgedAt: new Date().toISOString(),
    }
    const valid = runs.filter((r) => r.passages.length > 0)
    if (valid.length === 0) { return { ...base, status: 'candidate', verdict: null, passages: null } }

    const passages = valid.flatMap((r) => r.passages).slice(0, 2)
    if (valid.length === 2 && valid[0].first !== valid[1].first) {
      return { ...base, status: 'rejected', verdict: 'mutual', passages }
    }
    const first = valid[0].first
    if (first === 'independent') { return { ...base, status: 'rejected', verdict: 'independent', passages } }
    if (first === 'together') { return { ...base, status: 'rejected', verdict: 'mutual', passages } }
    if (first === 'pre') { return { ...base, status: 'confirmed', verdict: 'prerequisite', passages } }
    return {
      ...base,
      ...directed(s, dep.node.id),
      signal: row.signal,
      status: 'confirmed',
      verdict: 'reversed',
      passages,
    }
  } finally {
    if (inflightPairControllers.get(row.id)?.controller === controller) { inflightPairControllers.delete(row.id) }
  }
}

// One judgment. first: 'pre' when the row's prerequisite comes first, 'dep' when the
// row's dependent does.
async function judgeOnce(
  row: Row,
  pre: ArticleFacts,
  dep: ArticleFacts,
  sources: Awaited<ReturnType<typeof loadSources>>,
  signal: AbortSignal,
): Promise<{ first: 'pre' | 'dep' | 'together' | 'independent'; passages: Array<JudgedPassage> }> {
  // Random order, so the model cannot read the direction from the order shown.
  const swapped = Math.random() < 0.5
  const [x, y] = swapped ? [dep, pre] : [pre, dep]
  // References to f in the other node's article.
  const refsTo = (f: ArticleFacts) => (f === pre ? row.refsBToA : row.refsAToB)
  const hints = [
    `- The article on Y refers to X ${refsTo(x)} times; the article on X refers to Y ${refsTo(y)} times.`,
    ...[
      [x, y],
      [y, x],
    ].flatMap(([of, in_]) => {
      const d = definition(of, in_)
      return d
        ? [`- The opening of the article on ${in_ === x ? 'X' : 'Y'} mentions ${of === x ? 'X' : 'Y'}: "${d}"`]
        : []
    }),
    ...userDescriptions(pre.node.id, dep.node.id).map(
      (d) => `- The learner's own note on how they relate: "${d.replaceAll('"', "'")}"`,
    ),
  ]
  const ordered = swapped ? [...sources].reverse() : sources
  const prompt = `X is "${x.node.term}". Y is "${y.node.term}".

Hints:
${hints.join('\n')}

${ordered.map(renderSource).join('\n\n')}`

  let feedback = ''
  let raw: RawVerdict | null = null
  let passages: Array<JudgedPassage> = []
  for (let attempt = 0; attempt < 2; attempt++) {
    raw = await askAgent<RawVerdict>(SYSTEM_PROMPT, SCHEMA, prompt + feedback, JUDGE_MODEL, {
      priority: 'background',
      signal,
    })
    passages = raw.passages
      .map((p) => locatePassage(p.paragraphId, p.quote, sources))
      .filter((p): p is JudgedPassage => !!p)
    if (passages.length > 0) { break }
    feedback = `\n\nYour previous answer's passages were not found verbatim in the articles. Copy the text exactly from one paragraph.`
  }
  if (!raw) { throw new Error('Prerequisite judge returned no verdict') }
  const lf = raw.learn_first
  const first = lf === 'X' || lf === 'Y' ? ((lf === 'X') !== swapped ? 'pre' : 'dep') : lf
  return { first, passages }
}

function userDescriptions(x: string, y: string): Array<string> {
  return db
    .select()
    .from(edges)
    .all()
    .flatMap((e) =>
      e.description && ((e.sourceId === x && e.targetId === y) || (e.sourceId === y && e.targetId === x)) ? [e.description] : [],
    )
}

async function inBatches<T>(items: Array<T>, size: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) { await Promise.all(items.slice(i, i + size).map(run)) }
}

// ---- Step 7: cycles and redundant edges ----

export function settleGraph() {
  db.update(prerequisites).set({ status: 'confirmed' }).where(eq(prerequisites.status, 'implied')).run()
  let confirmed = db.select().from(prerequisites).where(eq(prerequisites.status, 'confirmed')).all()

  // Break each cycle at its weakest edge. User-flipped edges are kept when possible.
  for (let cycle = findCycle(confirmed); cycle; cycle = findCycle(confirmed)) {
    const weakest = [...cycle].sort((p, q) => weight(p) - weight(q))[0]
    warning('prerequisite cycle: {cycle}; returning {pairKey} to candidate', {
      cycle: cycle.map((r) => `${r.prerequisiteId}->${r.dependentId}`).join(', '),
      pairKey: weakest.pairKey,
    })
    db.update(prerequisites).set({ status: 'candidate' }).where(eq(prerequisites.id, weakest.id)).run()
    confirmed = confirmed.filter((r) => r.id !== weakest.id)
  }

  // Transitive reduction: an edge is implied when another path connects its ends.
  for (const edge of confirmed) {
    if (reachable(edge.prerequisiteId, edge.dependentId, confirmed, edge.id)) {
      db.update(prerequisites).set({ status: 'implied' }).where(eq(prerequisites.id, edge.id)).run()
    }
  }
}

function weight(r: Row): number {
  return (r.userLabel ? 1e6 : 0) + confidence(r)
}

function findCycle(rows: Array<Row>): Array<Row> | null {
  const out = new Map<string, Array<Row>>()
  for (const r of rows) { out.set(r.prerequisiteId, [...(out.get(r.prerequisiteId) ?? []), r]) }
  const state = new Map<string, 'open' | 'done'>()
  const path: Array<Row> = []
  const visit = (n: string): Array<Row> | null => {
    state.set(n, 'open')
    for (const r of out.get(n) ?? []) {
      if (state.get(r.dependentId) === 'open') {
        const start = path.findIndex((p) => p.prerequisiteId === r.dependentId)
        return [...path.slice(start === -1 ? path.length : start), r]
      }
      if (state.has(r.dependentId)) { continue }
      path.push(r)
      const found = visit(r.dependentId)
      if (found) { return found }
      path.pop()
    }
    state.set(n, 'done')
    return null
  }
  for (const r of rows) {
    if (state.has(r.prerequisiteId)) { continue }
    const found = visit(r.prerequisiteId)
    if (found) { return found }
  }
  return null
}

function reachable(from: string, to: string, rows: Array<Row>, skipId: string): boolean {
  const seen = new Set([from])
  const stack = [from]
  for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
    for (const r of rows) {
      if (r.id === skipId || r.prerequisiteId !== n || seen.has(r.dependentId)) { continue }
      if (r.dependentId === to) { return true }
      seen.add(r.dependentId)
      stack.push(r.dependentId)
    }
  }
  return false
}
