import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { parse } from 'node-html-parser'
import type { GapCheck, GapPassage, JudgedPassage } from '../shared/types.ts'
import { normalize } from './articleText.ts'
import { db } from './db.ts'
import { askAgent, FAST_MODEL, JUDGE_MODEL, loadSources, locatePassage, type Source } from './judge.ts'
import { components, domainMembers, domains, explanations, nodes } from './schema.ts'
import { nodeArticle } from './sources.ts'
import { getArticle } from './wikipedia.ts'

// Bumped when the extraction contract changes so cached rows refresh automatically.
const EXTRACT_MODEL_TAG = `${JUDGE_MODEL}:v25`

type ComponentKind = 'identity' | 'rule' | 'boundary' | 'relation'
type ComponentTier = 'core' | 'extended'

interface RawComponent {
  paragraphId: string
  quote: string
  atomicKnowledge: string[]
  label: string
  statement: string
  subject: string
  kind: ComponentKind
  tier: ComponentTier
  why: string
}

const EXTRACT_SYSTEM = `You decompose a Wikipedia article about a concept into discrete, load-bearing knowledge statements. Use ONLY the article text given, not outside knowledge.

Classify each statement:
- subject: the single concept that is the grammatical/conceptual SUBJECT being defined or characterized (either the target concept or another linked concept).
- kind:
  - "identity": what the concept is, its defining property, unit, or qualitative behavior
  - "rule": intrinsic quantitative law, scaling/combination rule, or conservation/invariance rule
  - "boundary": where the model holds/breaks, edge cases, or common misconceptions
  - "relation": how the concept connects to or is used by another named concept
- tier:
  - "core": the minimum conceptual foundation a learner needs about the target concept itself to build downstream concepts on top of it (no derivations, history, or specialized regimes).
  - "extended": downstream/derived concepts, relationships to other concepts (including how the concept creates or acts on another field/concept), deeper math/derivations, history, applications, delegated sub-topics, secondary/advanced regimes (e.g. dynamic, frequency-dependent, relativistic, idealized extreme limits, or microscopic details), bookkeeping/naming conventions, fine sub-parts, or other domains.

Subject + Link test ("core" vs. "extended"):
Each paragraph lists linked Wikipedia articles in (links: ...), and delegated sections list [Main article: ...].
1. Target concept is SUBJECT -> candidate for "core": defines or characterizes the target concept itself; linked articles are just ingredients/prerequisites (e.g. defining Inflation using Currency or Purchasing power).
2. A LINKED concept X is the true SUBJECT (or introduces a downstream concept X with its own article) -> "extended": X belongs on its own node (e.g. on "Inflation", defining "Hyperinflation").
3. Essential nature exception: an irreducible defining fact about the target concept itself in a delegated section can stay "core".
4. Keep "relation" statements OUT of "core" (put in "extended"). When an Active domain is given, route cases or regimes from other domains to "extended".

Granularity & Anti-Split Rules:
- One cohesive idea = one core statement. Never emit two core statements for halves, paraphrases, or cause-and-effect pairs of the same idea (e.g. mechanism + effect, two structural halves, a property + its scaling, or a tradeoff's two sides).
- Distinct aspects in separate paragraphs (e.g. conceptual definition vs. mathematical law, or named unit) may be separate core statements—never merge across paragraphs.
- Exclude vocabulary labels ("is called Y"), generic meta-commentary ("simplifies problems" without a mechanism), analogies, worked examples, and minor corollaries.
- Soft cap: most foundational concepts need 3–5 core statements (occasionally 2 or 6); never pad. If you have more than 4 core items, strictly review and move any secondary/advanced regime, idealized extreme limit, fine sub-part, naming detail, derivation, or split to "extended".
- Order core statements from most to least foundational. In "why", write one concise sentence justifying the tier.

Grounding & Atomic Knowledge (quote -> atomic -> statement):
- FIRST copy 1–2 adjacent full sentences verbatim from one paragraph with its paragraphId (e.g. "mwCw")—include the second sentence when it completes a paired contrast, tradeoff, or defining equation. Copy ONLY from paragraph text, NEVER from "(links: ...)". No paraphrasing, "...", or merging paragraphs.
- SECOND, for every "core" item, emit "atomicKnowledge": the minimum short conceptual clauses literally supported by "quote" that a learner MUST capture. Default to 1 clause for a single idea; use 2 (rarely 3) only for genuinely paired halves (contrast, tradeoff, dual definition, or defining equation in "quote"). Omit secondary elaborations, derivations, base-unit expansions, memorized constants/dates, naming aliases, and material/sub-part trivia. For "extended" items, return [].
- THIRD, write a concise 1-sentence "statement" synthesizing those exact "atomicKnowledge" clauses (for "extended", distilling "quote")—NEVER add any claim, name, formula, or symbol not literally in "quote".`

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
          atomicKnowledge: { type: 'array', items: { type: 'string' } },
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
          'atomicKnowledge',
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

type ComponentRow = typeof components.$inferSelect

function domainContext(domainId: string | null, excludeNodeId: string): { name: string; siblings: string[] } | null {
  if (!domainId) return null
  const domain = db.select().from(domains).where(eq(domains.id, domainId)).get()
  if (!domain) return null
  const center = db.select().from(nodes).where(eq(nodes.id, domain.centerNodeId)).get()
  if (!center) return null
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
function parseArticleMetadata(
  html: string,
  articleTitle: string,
): { hatnotes: Map<string, string[]>; paragraphLinks: Map<string, string[]> } {
  const root = parse(html)
  const hatnotes = new Map<string, string[]>()
  for (const sec of root.querySelectorAll('section')) {
    const heading = normalize(sec.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')?.textContent ?? '')
    if (!heading) continue
    const notes = sec
      .querySelectorAll(':scope > .hatnote, :scope > div.hatnote')
      .map((h) => normalize(h.textContent))
      .filter((t) => /^main articles?:/i.test(t))
    if (notes.length > 0) hatnotes.set(heading, notes)
  }

  const selfNorm = articleTitle.replace(/_/g, ' ').toLowerCase()
  const paragraphLinks = new Map<string, string[]>()
  for (const el of root.querySelectorAll('p[id], li[id]')) {
    const id = el.getAttribute('id')
    if (!id) continue
    const seen = new Set<string>()
    const titles: string[] = []
    for (const a of el.querySelectorAll('a[rel="mw:WikiLink"]')) {
      if (a.closest('sup.reference, .mw-ref')) continue
      const href = a.getAttribute('href') ?? ''
      if (!href.startsWith('./')) continue
      const raw = decodeURIComponent(href.slice(2).split('#')[0]).replace(/_/g, ' ')
      if (!raw || raw.includes(':') || raw.toLowerCase() === selfNorm) continue
      const key = raw.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      titles.push(raw)
    }
    if (titles.length > 0) paragraphLinks.set(id, titles)
  }
  return { hatnotes, paragraphLinks }
}

function renderSourceWithLinks(
  s: Source,
  hatnotes: Map<string, string[]>,
  paragraphLinks: Map<string, string[]>,
): string {
  let section = ''
  const lines: string[] = []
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

// Deduplicate concurrent extractions and cache recent gap checks in memory so
// background prefetching (on node creation / explanation save) makes "I understand this" instant.
const inflightExtract = new Map<string, Promise<ComponentRow[]>>()
const coverageCache = new Map<string, { fingerprint: string; result: GapCheck }>()
const inflightCoverage = new Map<string, { fingerprint: string; promise: Promise<GapCheck> }>()

function slotKey(nodeId: string, effectiveDomainId: string | null) {
  return `${nodeId}:${effectiveDomainId ?? ''}`
}

function coverageFingerprint(core: ComponentRow[], own: Array<{ id: string; text: string }>) {
  const cKey = core.map((c) => c.id).join(',')
  const eKey = own.map((e) => `${e.id}:${e.text}`).join('\u0000')
  return `${cKey}::${eKey}`
}

export function invalidateCoverage(nodeId: string) {
  const prefix = `${nodeId}:`
  for (const k of coverageCache.keys()) if (k.startsWith(prefix)) coverageCache.delete(k)
  for (const k of inflightCoverage.keys()) if (k.startsWith(prefix)) inflightCoverage.delete(k)
}

// Load cached components for (node, domain, article revision), or extract and cache them.
export async function ensureComponents(
  node: typeof nodes.$inferSelect,
  domainId: string | null,
): Promise<ComponentRow[]> {
  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
  const key = slotKey(node.id, effectiveDomainId)
  const existing = inflightExtract.get(key)
  if (existing) return existing

  const run = extractOrLoadComponents(node, effectiveDomainId, scope).finally(() => {
    inflightExtract.delete(key)
  })
  inflightExtract.set(key, run)
  return run
}

async function extractOrLoadComponents(
  node: typeof nodes.$inferSelect,
  effectiveDomainId: string | null,
  scope: { name: string; siblings: string[] } | null,
): Promise<ComponentRow[]> {
  const title = await nodeArticle(node)
  if (!title) throw new Error('No Wikipedia article linked to this node')
  const sources = await loadSources([title])
  const source = sources[0]
  if (!source) throw new Error('No source article to extract components from')

  const domainMatch = effectiveDomainId ? eq(components.domainId, effectiveDomainId) : isNull(components.domainId)

  const cached = db
    .select()
    .from(components)
    .where(and(eq(components.nodeId, node.id), domainMatch))
    .orderBy(asc(components.rank))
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
  const { hatnotes, paragraphLinks } = rawArticle
    ? parseArticleMetadata(rawArticle.html, source.title)
    : { hatnotes: new Map<string, string[]>(), paragraphLinks: new Map<string, string[]>() }
  const domainLine = scope
    ? `Active domain: ${scope.name}${scope.siblings.length ? `\nOther concepts in this domain: ${scope.siblings.join(', ')}` : ''}\n`
    : ''
  const basePrompt = `Target concept: "${node.term}"\n${domainLine}\n${renderSourceWithLinks(source, hatnotes, paragraphLinks)}`

  let feedback = ''
  let grounded: Array<RawComponent & { passage: JudgedPassage }> = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await askAgent<{ components: RawComponent[] }>(EXTRACT_SYSTEM, EXTRACT_SCHEMA, basePrompt + feedback)
    const checked = raw.components.map((c) => ({ ...c, passage: locatePassage(c.paragraphId, c.quote, sources) }))
    const bad = checked.filter((c) => !c.passage)
    grounded = checked.filter((c): c is RawComponent & { passage: JudgedPassage } => !!c.passage)
    if (bad.length === 0) break
    feedback = `\n\nThese quotes were not found verbatim in the article:\n${bad
      .map((b) => `- [${b.paragraphId}] ${b.quote}`)
      .join('\n')}\nCopy each quote character for character from one paragraph.`
  }

  if (grounded.length === 0) throw new Error('Could not extract grounded components from the article')

  const createdAt = new Date().toISOString()
  const rows: ComponentRow[] = grounded.map((c, rank) => ({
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
    passage: c.passage,
    model: EXTRACT_MODEL_TAG,
    createdAt,
  }))

  // Replace any stale cached rows for this (node, domain) pair.
  db.delete(components).where(and(eq(components.nodeId, node.id), domainMatch)).run()
  for (const row of rows) db.insert(components).values(row).run()
  invalidateCoverage(node.id)
  return rows
}

// Check which core components of a node are not yet covered by the learner's explanations.
// Returns passage pointers (and an on-demand non-spoiler hint for partial gaps).
export async function checkNodeGaps(nodeId: string, domainId: string | null): Promise<GapCheck> {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node) throw new Error('Node not found')

  const own = db
    .select()
    .from(explanations)
    .where(eq(explanations.nodeId, nodeId))
    .orderBy(asc(explanations.createdAt))
    .all()
  if (own.length === 0) throw new Error('Write a note before checking for gaps')

  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
  const key = slotKey(node.id, effectiveDomainId)

  const all = await ensureComponents(node, effectiveDomainId)
  const core = all.filter((c) => c.tier === 'core')
  if (core.length === 0) return { totalCore: 0, coveredCount: 0, gaps: [] }

  const fp = coverageFingerprint(core, own)
  const cached = coverageCache.get(key)
  if (cached && cached.fingerprint === fp) return cached.result

  const pending = inflightCoverage.get(key)
  if (pending && pending.fingerprint === fp) return pending.promise

  const compList = core
    .map((c, i) => {
      const quote = (c.passage as JudgedPassage).quote
      const atoms = Array.isArray(c.atomicKnowledge)
        ? c.atomicKnowledge.map((a) => a.trim()).filter(Boolean)
        : []
      const checklist = atoms.length > 0 ? atoms : [c.statement]
      const checklistLines = checklist.map((item) => `      - ${item}`).join('\n')
      return `[${i}] (${c.kind}) ${c.label}\n    atomicKnowledge checklist (grade STRICTLY against these):\n${checklistLines}\n    Context only (do not require details omitted from the checklist above):\n      Summary: ${c.statement}\n      Source quote: "${quote}"`
    })
    .join('\n')
  const expList = own.map((e, i) => `(${i + 1}) ${e.text}`).join('\n\n')
  const prompt = `Target concept: "${node.term}"

<core_components>
${compList}
</core_components>

<learner_explanations>
${expList}
</learner_explanations>`

  const run = (async () => {
    const out = await askAgent<{
      results: Array<{ index: number; status: 'covered' | 'partial' | 'uncovered'; hint: string }>
    }>(COVERAGE_SYSTEM, COVERAGE_SCHEMA, prompt, FAST_MODEL)

    const resultByIndex = new Map(out.results.map((r) => [r.index, r]))
    let coveredCount = 0
    const gaps: GapPassage[] = []
    core.forEach((c, i) => {
      const entry = resultByIndex.get(i)
      const status = entry?.status ?? 'uncovered'
      if (status === 'covered') {
        coveredCount++
      } else {
        const hint = status === 'partial' && entry?.hint?.trim() ? entry.hint.trim() : undefined
        gaps.push({
          componentId: c.id,
          status,
          passage: c.passage as JudgedPassage,
          ...(hint ? { hint } : {}),
        })
      }
    })

    const result: GapCheck = { totalCore: core.length, coveredCount, gaps }
    coverageCache.set(key, { fingerprint: fp, result })
    return result
  })().finally(() => {
    if (inflightCoverage.get(key)?.fingerprint === fp) inflightCoverage.delete(key)
  })

  inflightCoverage.set(key, { fingerprint: fp, promise: run })
  return run
}

// Best-effort background extraction when a node gets an article.
export function prefetchComponents(nodeId: string, domainId: string | null): void {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node?.articleTitle) return
  void ensureComponents(node, domainId).catch((err) => {
    console.warn(`[components] background extract failed for "${node.term}":`, (err as Error).message)
  })
}

// Best-effort background coverage check when an explanation is added/changed.
export function prefetchGapCheck(nodeId: string, domainId: string | null): void {
  void checkNodeGaps(nodeId, domainId).catch((err) => {
    console.warn(`[components] background gap check failed for ${nodeId}:`, (err as Error).message)
  })
}
