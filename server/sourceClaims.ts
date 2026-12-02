import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { warning } from '@pydantic/logfire-node'
import { parse } from 'node-html-parser'
import { errorMessage } from '../shared/errorMessage.ts'
import type { SourcePassage, UnderstandingCheck, UnderstandingCheckGap } from '../shared/types.ts'
import { createAbortError, isAbortError } from './agentLimiter.ts'
import type { AgentPriority } from './agentLimiter.ts'
import { normalize } from './articleText.ts'
import { ATOMIC_SYSTEM, CRITIC_SYSTEM, EXTRACT_SYSTEM } from './sourceClaimPrompts.ts'
import { db } from './db.ts'
import { askAgent, FAST_MODEL, JUDGE_MODEL, loadSources, locatePassage } from './judge.ts'
import type { Source } from './judge.ts'
import { domainMembers, domains, nodes, notes, sourceClaims } from './schema.ts'
import { nodeArticle } from './sources.ts'
import { getArticle } from './wikipedia.ts'

// Bumped when the extraction contract changes so cached rows refresh automatically.
const EXTRACT_MODEL_TAG = `${JUDGE_MODEL}:v41-c2-sonnet+a2`

type SourceClaimKind = 'identity' | 'rule' | 'boundary' | 'relation'
type SourceClaimTier = 'core' | 'extended'

interface RawSourceClaim {
  paragraphId: string
  quote: string
  atomicKnowledge?: Array<string>
  label: string
  statement: string
  subject: string
  kind: SourceClaimKind
  tier: SourceClaimTier
  why: string
}

interface CriticOutput {
  decisions: Array<{
    index: number
    tier: SourceClaimTier
    kind: SourceClaimKind
    statement: string
    why: string
  }>
}

interface AtomicOutput {
  items: Array<{
    index: number
    atomicKnowledge: Array<string>
  }>
}

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    components: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          paragraphId: { type: 'string' },
          quote: { type: 'string' },
          label: { type: 'string' },
          statement: { type: 'string' },
          subject: { type: 'string' },
          kind: { type: 'string', enum: ['identity', 'rule', 'boundary', 'relation'] },
          tier: { type: 'string', enum: ['core', 'extended'] },
          why: { type: 'string' },
        },
        required: [
          'paragraphId',
          'quote',
          'label',
          'statement',
          'subject',
          'kind',
          'tier',
          'why',
        ],
        additionalProperties: false,
      },
    },
  },
  required: ['components'],
  additionalProperties: false,
}

const CRITIC_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          tier: { type: 'string', enum: ['core', 'extended'] },
          kind: { type: 'string', enum: ['identity', 'rule', 'boundary', 'relation'] },
          statement: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['index', 'tier', 'kind', 'statement', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['decisions'],
  additionalProperties: false,
}

const ATOMIC_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          atomicKnowledge: { type: 'array', items: { type: 'string' } },
        },
        required: ['index', 'atomicKnowledge'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
}

const COVERAGE_SYSTEM = `You check whether a learner's explanations for a concept cover each of its core knowledge components.

Evaluate the learner's explanations as a whole:
- Explanations are append-only, so later explanations may refine or correct earlier mistakes. Judge the learner's current understanding across all their explanations, and do not penalize an earlier false start if a later explanation gets it right.
- Explanations may be dictated through speech-to-text. Ignore filler words, homophones, and transcription slips when they do not change the meaning.
- Do not require textbook wording—if the learner captures an atomic item accurately in their own words (including equivalent domain terms, e.g. "electrostatics" for "electric-field settings"), count that item as covered.
- Grade STRICTLY against each component's atomicKnowledge checklist. The summary statement and source quote are provided for disambiguation/context only—NEVER penalize the learner for omitting details not in the atomicKnowledge checklist (such as multi-digit constants, years/dates, prerequisite definitions, or parenthetical lists/examples).

For EVERY component (by 0-based index), return:
- "covered": all atomic items in the component's checklist are accurately captured in the learner's own words.
- "partial": some atomic items are covered (or an item is only partially right), and at least one atomic item is missing or wrong.
- "uncovered": none of the atomic items in the checklist are addressed.
- "hint": ONLY when status is "partial", write ONE short non-spoiler question (max 18 words) addressed directly to the learner in second person ("you")—never say "the learner"—targeting the specific missing atomic item without stating the answer (e.g. "What does that assumption prevent from happening to the rest of the system?"). For "covered" or "uncovered", return an empty string "".`

const COVERAGE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          status: { type: 'string', enum: ['covered', 'partial', 'uncovered'] },
          hint: { type: 'string' },
        },
        required: ['index', 'status', 'hint'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
}

type SourceClaimRow = typeof sourceClaims.$inferSelect

function domainContext(domainId: string | null, excludeNodeId: string): { name: string; siblings: Array<string> } | null {
  if (!domainId) { return null }
  const domain = db.select().from(domains).where(eq(domains.id, domainId)).get()
  if (!domain) { return null }
  const center = db.select().from(nodes).where(eq(nodes.id, domain.centerNodeId)).get()
  if (!center) { return null }
  const memberIds = db
    .select({ nodeId: domainMembers.nodeId })
    .from(domainMembers)
    .where(eq(domainMembers.domainId, domain.id))
    .all()
    .map((m) => m.nodeId)
  const allNodes = db.select().from(nodes).all()
  const byId = new Map(allNodes.map((n) => [n.id, n.term]))
  const siblings = memberIds
    .filter((id) => id !== excludeNodeId)
    .map((id) => byId.get(id))
    .filter((t): t is string => !!t)
    .sort()
  return { name: center.term, siblings }
}

// Map each section heading to its "Main article: ..." hatnotes and each paragraph id to its outgoing wikilinks.
function parseArticleMetadata(html: string, articleTitle: string) {
  const root = parse(html)
  const hatnotes = new Map<string, Array<string>>()
  for (const sec of root.querySelectorAll('section')) {
    const heading = normalize(sec.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')?.textContent ?? '')
    if (!heading) { continue }
    const notes = sec
      .querySelectorAll(':scope > .hatnote, :scope > div.hatnote')
      .map((h) => normalize(h.textContent))
      .filter((t) => /^main articles?:/i.test(t))
    if (notes.length > 0) { hatnotes.set(heading, notes) }
  }

  const selfNorm = articleTitle.replaceAll('_', ' ').toLowerCase()
  const paragraphLinks = new Map<string, Array<string>>()
  for (const el of root.querySelectorAll('p[id], li[id]')) {
    const id = el.getAttribute('id')
    if (!id) { continue }
    const seen = new Set<string>()
    const titles: Array<string> = []
    for (const a of el.querySelectorAll('a[rel="mw:WikiLink"]')) {
      if (a.closest('sup.reference, .mw-ref')) { continue }
      const href = a.getAttribute('href') ?? ''
      if (!href.startsWith('./')) { continue }
      const raw = decodeURIComponent(href.slice(2).split('#')[0]).replaceAll('_', ' ')
      if (!raw || raw.includes(':') || raw.toLowerCase() === selfNorm) { continue }
      const key = raw.toLowerCase()
      if (seen.has(key)) { continue }
      seen.add(key)
      titles.push(raw)
    }
    if (titles.length > 0) { paragraphLinks.set(id, titles) }
  }
  return { hatnotes, paragraphLinks }
}

function renderSourceWithLinks(
  s: Source,
  hatnotes: Map<string, Array<string>>,
  paragraphLinks: Map<string, Array<string>>,
): string {
  let section = ''
  const lines: Array<string> = []
  for (const p of s.paragraphs) {
    if (p.section !== section) {
      section = p.section
      const notes = hatnotes.get(section)
      lines.push(notes ? `\n## ${section} [${notes.join(' | ')}]` : `\n## ${section}`)
    }
    lines.push(`[${p.id}] ${p.text}`)
    const links = paragraphLinks.get(p.id)
    if (links && links.length > 0) {
      lines.push(`  (links: ${links.join(', ')})`)
    }
  }
  return `<article title="${s.title}">${lines.join('\n')}\n</article>`
}

interface InflightExtractHandle {
  promise: Promise<Array<SourceClaimRow>>
  controller: AbortController
  priority: AgentPriority
  promoteCurrent: (() => void) | null
  promote: () => void
}

interface InflightCoverageHandle {
  fingerprint: string
  promise: Promise<UnderstandingCheck>
  controller: AbortController
  priority: AgentPriority
  promoteCurrent: (() => void) | null
  promote: () => void
  hasBackgroundOwner: boolean
  interactiveWaiters: number
}

// Deduplicate concurrent extractions and cache recent Understanding Checks in memory so
// background prefetching (on node creation / note save) makes "Check understanding" instant.
const inflightExtract = new Map<string, InflightExtractHandle>()
const coverageCache = new Map<string, { fingerprint: string; result: UnderstandingCheck }>()
const inflightCoverage = new Map<string, InflightCoverageHandle>()

function slotKey(nodeId: string, effectiveDomainId: string | null) {
  return `${nodeId}:${effectiveDomainId ?? ''}`
}

function coverageFingerprint(core: Array<SourceClaimRow>, own: Array<{ id: string; text: string }>) {
  const cKey = core.map((c) => c.id).join(',')
  const eKey = own.map((e) => `${e.id}:${e.text}`).join('\u0000')
  return `${cKey}::${eKey}`
}

function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) { return promise }
  if (signal.aborted) { return Promise.reject(createAbortError(signal.reason)) }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal.reason))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

export function invalidateCoverage(nodeId: string) {
  const prefix = `${nodeId}:`
  for (const k of coverageCache.keys()) { if (k.startsWith(prefix)) { coverageCache.delete(k) } }
  for (const [k, handle] of inflightCoverage.entries()) {
    if (k.startsWith(prefix)) {
      inflightCoverage.delete(k)
      if (!handle.controller.signal.aborted) { handle.controller.abort('Coverage invalidated') }
    }
  }
}

export function invalidateNode(nodeId: string) {
  invalidateCoverage(nodeId)
  const prefix = `${nodeId}:`
  for (const [k, handle] of inflightExtract.entries()) {
    if (k.startsWith(prefix)) {
      inflightExtract.delete(k)
      if (!handle.controller.signal.aborted) { handle.controller.abort('Node invalidated') }
    }
  }
}

// Load cached Source Claims for (node, domain, article revision), or extract and cache them.
export async function ensureSourceClaims(
  node: typeof nodes.$inferSelect,
  domainId: string | null,
  options?: { priority?: AgentPriority },
): Promise<Array<SourceClaimRow>> {
  const priority: AgentPriority = options?.priority ?? 'interactive'
  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
  const key = slotKey(node.id, effectiveDomainId)
  const existing = inflightExtract.get(key)
  if (existing) {
    if (priority === 'interactive') { existing.promote() }
    return existing.promise
  }

  const controller = new AbortController()
  const handle: InflightExtractHandle = {
    promise: Promise.resolve([]),
    controller,
    priority,
    promoteCurrent: null,
    promote() {
      if (this.priority === 'interactive') { return }
      this.priority = 'interactive'
      this.promoteCurrent?.()
    },
  }
  const run = extractOrLoadSourceClaims(node, effectiveDomainId, scope, handle).finally(() => {
    if (inflightExtract.get(key) === handle) { inflightExtract.delete(key) }
  })
  handle.promise = run
  inflightExtract.set(key, handle)
  return run
}

async function extractOrLoadSourceClaims(
  node: typeof nodes.$inferSelect,
  effectiveDomainId: string | null,
  scope: { name: string; siblings: Array<string> } | null,
  handle: InflightExtractHandle,
): Promise<Array<SourceClaimRow>> {
  const checkAborted = () => {
    if (handle.controller.signal.aborted) { throw createAbortError(handle.controller.signal.reason) }
  }
  const agentOpts = () => ({
    priority: handle.priority,
    signal: handle.controller.signal,
    onQueued: (promote: () => void) => {
      handle.promoteCurrent = promote
      if (handle.priority === 'interactive') { promote() }
    },
  })

  const title = await nodeArticle(node)
  checkAborted()
  if (!title) { throw new Error('No Wikipedia article linked to this node') }
  const sources = await loadSources([title])
  checkAborted()
  const source = sources[0]
  if (!source) { throw new Error('No source article to extract Source Claims from') }

  const domainMatch = effectiveDomainId ? eq(sourceClaims.domainId, effectiveDomainId) : isNull(sourceClaims.domainId)

  const cached = db
    .select()
    .from(sourceClaims)
    .where(and(eq(sourceClaims.nodeId, node.id), domainMatch))
    .orderBy(asc(sourceClaims.rank))
    .all()

  if (
    cached.length > 0 &&
    cached[0].articleTitle === source.title &&
    cached[0].articleRevision === source.revision &&
    cached[0].model === EXTRACT_MODEL_TAG
  ) {
    return cached
  }

  const rawArticle = await getArticle(source.title)
  checkAborted()
  const { hatnotes, paragraphLinks } = rawArticle
    ? parseArticleMetadata(rawArticle.html, source.title)
    : { hatnotes: new Map<string, Array<string>>(), paragraphLinks: new Map<string, Array<string>>() }
  const domainLine = scope
    ? `Active domain: ${scope.name}${scope.siblings.length ? `\nOther concepts in this domain: ${scope.siblings.join(', ')}` : ''}\n`
    : ''
  const basePrompt = `Target concept: "${node.term}"\n${domainLine}\n${renderSourceWithLinks(source, hatnotes, paragraphLinks)}`

  let feedback = ''
  let grounded: Array<RawSourceClaim & { sourcePassage: SourcePassage }> = []
  for (let attempt = 0; attempt < 2; attempt++) {
    checkAborted()
    const raw = await askAgent<{ components: Array<RawSourceClaim> }>(
      EXTRACT_SYSTEM,
      EXTRACT_SCHEMA,
      basePrompt + feedback,
      JUDGE_MODEL,
      agentOpts(),
    )
    const checked = raw.components.map((c) => ({ ...c, sourcePassage: locatePassage(c.paragraphId, c.quote, sources) }))
    const bad = checked.filter((c) => !c.sourcePassage)
    grounded = checked.filter((c): c is RawSourceClaim & { sourcePassage: SourcePassage } => !!c.sourcePassage)
    if (bad.length === 0) { break }
    feedback = `\n\nThese quotes were not found verbatim in the article:\n${bad
      .map((b) => `- [${b.paragraphId}] ${b.quote}`)
      .join('\n')}\nCopy each quote character for character from one paragraph.`
  }

  checkAborted()
  if (grounded.length === 0) { throw new Error('Could not extract grounded Source Claims from the article') }

  // Stage 1B (Sonnet): Precision Critic audits the full contrastive candidate pool without initial_tier/why bias.
  const criticDomainLine = scope ? `Active domain: ${scope.name}\n` : ''
  const criticPrompt = `Target concept: "${node.term}"\n${criticDomainLine}\nCandidate statements (${grounded.length}):\n\n${grounded
    .map(
      (x, i) =>
        `[${i}] (${x.kind} | subj: ${x.subject} | para: ${x.paragraphId}) ${x.label}\n  statement: ${x.statement}\n  quote: "${x.quote}"`,
    )
    .join('\n\n')}`
  const criticOut = await askAgent<CriticOutput>(CRITIC_SYSTEM, CRITIC_SCHEMA, criticPrompt, FAST_MODEL, agentOpts())
  checkAborted()
  const ordered: Array<RawSourceClaim & { sourcePassage: SourcePassage }> = []
  const seen = new Set<number>()
  for (const d of criticOut.decisions) {
    if (d.index < 0 || d.index >= grounded.length || seen.has(d.index)) { continue }
    seen.add(d.index)
    const orig = grounded[d.index]
    ordered.push({
      ...orig,
      tier: d.tier,
      kind: d.kind,
      statement: d.statement.trim() || orig.statement,
      why: d.why.trim() || orig.why,
      atomicKnowledge: [],
    })
  }
  grounded.forEach((orig, i) => {
    if (!seen.has(i)) {
      ordered.push({ ...orig, tier: 'extended', atomicKnowledge: [] })
    }
  })

  // Stage 2 (Sonnet): Distill crisp Atomic Knowledge clauses for surviving core items.
  const coreItems = ordered.filter((c) => c.tier === 'core')
  if (coreItems.length > 0) {
    checkAborted()
    const atomicPrompt = `Target concept: "${node.term}"\n\n${coreItems
      .map((x, i) => `[${i}] (${x.kind}) ${x.label}\n  statement: ${x.statement}\n  quote: "${x.quote}"`)
      .join('\n\n')}`
    const atomicOut = await askAgent<AtomicOutput>(ATOMIC_SYSTEM, ATOMIC_SCHEMA, atomicPrompt, FAST_MODEL, agentOpts())
    const byIdx = new Map(atomicOut.items.map((it) => [it.index, it.atomicKnowledge]))
    coreItems.forEach((x, i) => {
      x.atomicKnowledge = byIdx.get(i) ?? []
    })
  }

  checkAborted()
  const createdAt = new Date().toISOString()
  const rows: Array<SourceClaimRow> = ordered.map((c, rank) => ({
    id: randomUUID(),
    nodeId: node.id,
    domainId: effectiveDomainId,
    articleTitle: source.title,
    articleRevision: source.revision,
    rank,
    tier: c.tier,
    kind: c.kind,
    label: c.label,
    statement: c.statement,
    atomicKnowledge: c.atomicKnowledge ?? [],
    why: c.why,
    sourcePassage: c.sourcePassage,
    model: EXTRACT_MODEL_TAG,
    createdAt,
  }))

  // Replace any stale cached rows for this (node, domain) pair.
  db.transaction((tx) => {
    tx.delete(sourceClaims).where(and(eq(sourceClaims.nodeId, node.id), domainMatch)).run()
    for (const row of rows) { tx.insert(sourceClaims).values(row).run() }
  })
  invalidateCoverage(node.id)
  return rows
}

function attachCoverageWaiter(
  key: string,
  handle: InflightCoverageHandle,
  priority: AgentPriority,
  signal?: AbortSignal,
): Promise<UnderstandingCheck> {
  if (priority === 'background') { return handle.promise }
  handle.interactiveWaiters++
  if (!signal) {
    return handle.promise.finally(() => {
      handle.interactiveWaiters = Math.max(0, handle.interactiveWaiters - 1)
    })
  }
  if (signal.aborted) {
    handle.interactiveWaiters = Math.max(0, handle.interactiveWaiters - 1)
    if (!handle.hasBackgroundOwner && handle.interactiveWaiters === 0) {
      if (inflightCoverage.get(key) === handle) { inflightCoverage.delete(key) }
      if (!handle.controller.signal.aborted) { handle.controller.abort(signal.reason) }
    }
    return Promise.reject(createAbortError(signal.reason))
  }
  return new Promise<UnderstandingCheck>((resolve, reject) => {
    let released = false
    const release = () => {
      if (released) { return }
      released = true
      signal.removeEventListener('abort', onAbort)
      handle.interactiveWaiters = Math.max(0, handle.interactiveWaiters - 1)
    }
    const onAbort = () => {
      release()
      if (!handle.hasBackgroundOwner && handle.interactiveWaiters === 0) {
        if (inflightCoverage.get(key) === handle) { inflightCoverage.delete(key) }
        if (!handle.controller.signal.aborted) { handle.controller.abort(signal.reason) }
      }
      reject(createAbortError(signal.reason))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    handle.promise.then(
      (value) => {
        release()
        resolve(value)
      },
      (error: unknown) => {
        release()
        reject(error)
      },
    )
  })
}

// Check which Core Knowledge Source Claims of a node are not yet covered by the learner's notes.
// Returns Source Passage pointers (and an on-demand non-spoiler hint for partial gaps).
export async function checkNodeUnderstanding(
  nodeId: string,
  domainId: string | null,
  options?: { priority?: AgentPriority; signal?: AbortSignal },
): Promise<UnderstandingCheck> {
  const priority: AgentPriority = options?.priority ?? 'interactive'
  const signal = options?.signal
  if (signal?.aborted) { throw createAbortError(signal.reason) }

  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node) { throw new Error('Node not found') }

  const own = db
    .select()
    .from(notes)
    .where(eq(notes.nodeId, nodeId))
    .orderBy(asc(notes.createdAt))
    .all()
  if (own.length === 0) { throw new Error('Write a note before checking understanding') }

  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
  const key = slotKey(node.id, effectiveDomainId)

  // Shared extraction stays durable on HTTP disconnect; only this caller stops waiting.
  const all = await raceSignal(ensureSourceClaims(node, effectiveDomainId, { priority }), signal)
  const core = all.filter((c) => c.tier === 'core')
  if (core.length === 0) { return { totalCore: 0, coveredCount: 0, gaps: [] } }

  const fp = coverageFingerprint(core, own)
  const cached = coverageCache.get(key)
  if (cached && cached.fingerprint === fp) { return cached.result }

  const pending = inflightCoverage.get(key)
  if (pending && pending.fingerprint === fp) {
    if (priority === 'interactive') { pending.promote() }
    else { pending.hasBackgroundOwner = true }
    return attachCoverageWaiter(key, pending, priority, signal)
  }

  const claimList = core
    .map((c, i) => {
      const { quote } = c.sourcePassage
      const atoms = Array.isArray(c.atomicKnowledge)
        ? c.atomicKnowledge.map((a) => a.trim()).filter(Boolean)
        : []
      const checklist = atoms.length > 0 ? atoms : [c.statement]
      const checklistLines = checklist.map((item) => `      - ${item}`).join('\n')
      return `[${i}] (${c.kind}) ${c.label}\n    atomicKnowledge checklist (grade STRICTLY against these):\n${checklistLines}\n    Context only (do not require details omitted from the checklist above):\n      Summary: ${c.statement}\n      Source quote: "${quote}"`
    })
    .join('\n')
  const noteList = own.map((e, i) => `(${i + 1}) ${e.text}`).join('\n\n')
  const prompt = `Target concept: "${node.term}"

<core_components>
${claimList}
</core_components>

<learner_explanations>
${noteList}
</learner_explanations>`

  const controller = new AbortController()
  const handle: InflightCoverageHandle = {
    fingerprint: fp,
    promise: Promise.resolve({ totalCore: 0, coveredCount: 0, gaps: [] }),
    controller,
    priority,
    promoteCurrent: null,
    promote() {
      if (this.priority === 'interactive') { return }
      this.priority = 'interactive'
      this.promoteCurrent?.()
    },
    hasBackgroundOwner: priority === 'background',
    interactiveWaiters: 0,
  }

  const run = (async () => {
    const out = await askAgent<{
      results: Array<{ index: number; status: 'covered' | 'partial' | 'uncovered'; hint: string }>
    }>(COVERAGE_SYSTEM, COVERAGE_SCHEMA, prompt, FAST_MODEL, {
      priority: handle.priority,
      signal: handle.controller.signal,
      onQueued: (promote) => {
        handle.promoteCurrent = promote
        if (handle.priority === 'interactive') { promote() }
      },
    })

    const resultByIndex = new Map(out.results.map((r) => [r.index, r]))
    let coveredCount = 0
    const gaps: Array<UnderstandingCheckGap> = []
    core.forEach((c, i) => {
      const entry = resultByIndex.get(i)
      const status = entry?.status ?? 'uncovered'
      if (status === 'covered') {
        coveredCount++
      } else {
        const hint = status === 'partial' && entry?.hint?.trim() ? entry.hint.trim() : undefined
        const gap: UnderstandingCheckGap = { sourceClaimId: c.id, status, sourcePassage: c.sourcePassage }
        if (hint) { gap.hint = hint }
        gaps.push(gap)
      }
    })

    const result: UnderstandingCheck = { totalCore: core.length, coveredCount, gaps }
    if (!handle.controller.signal.aborted) {
      coverageCache.set(key, { fingerprint: fp, result })
    }
    return result
  })().finally(() => {
    if (inflightCoverage.get(key) === handle) { inflightCoverage.delete(key) }
  })

  handle.promise = run
  inflightCoverage.set(key, handle)
  return attachCoverageWaiter(key, handle, priority, signal)
}

// Best-effort background extraction when a node gets an article.
export function prefetchSourceClaims(nodeId: string, domainId: string | null): void {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node?.articleTitle) { return }
  void ensureSourceClaims(node, domainId, { priority: 'background' }).catch((error: unknown) => {
    if (isAbortError(error)) { return }
    warning('[sourceClaims] background extract failed for "{term}": {error}', { term: node.term, error: errorMessage(error) })
  })
}

// Best-effort background Understanding Check when a note is added/changed.
export function prefetchUnderstandingCheck(nodeId: string, domainId: string | null): void {
  void checkNodeUnderstanding(nodeId, domainId, { priority: 'background' }).catch((error: unknown) => {
    if (isAbortError(error)) { return }
    warning('[sourceClaims] background understanding check failed for {nodeId}: {error}', { nodeId, error: errorMessage(error) })
  })
}
