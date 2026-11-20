import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { GapCheck, GapPassage, JudgedPassage } from '../shared/types.ts'
import { db } from './db.ts'
import { askAgent, JUDGE_MODEL, loadSources, locatePassage, renderSource } from './judge.ts'
import { components, domainMembers, domains, explanations, nodes } from './schema.ts'
import { nodeArticle } from './sources.ts'

type ComponentKind = 'identity' | 'rule' | 'boundary' | 'relation'
type ComponentTier = 'core' | 'extended'

interface RawComponent {
  label: string
  statement: string
  why: string
  kind: ComponentKind
  tier: ComponentTier
  paragraphId: string
  quote: string
}

const EXTRACT_SYSTEM = `You decompose a Wikipedia article about a concept into discrete, load-bearing knowledge components.

Use ONLY the article text you are given, not your own knowledge.

For each component, classify:
- kind:
  - "identity": what the concept is, its defining property, or qualitative behavior
  - "rule": quantitative law, scaling relationship, conservation/invariance rule, or unit
  - "boundary": conditions where the model holds/breaks, edge cases, or common confusions
  - "relation": how it connects to another core concept
- tier:
  - "core": essential for a working foundational understanding of the target concept itself (scoped to the active domain when one is given).
  - "extended": deeper math, historical discovery, relativistic/quantum regimes, specialized applications, or aspects belonging to other domains.

What counts as ONE core component (granularity & scope):
- One load-bearing mechanism or idea = one component. Keep a concept's definition, vector/scalar nature, and direct formula together rather than splitting them into separate micro-facts.
- Own the target node, not its neighbors: do not repeat prerequisite facts from other concepts or pull in the internal mechanics of sibling concepts (especially those listed in the active domain). A brief "relation" interface to a neighbor is fine only when essential to understanding the target concept.
- Exclude vocabulary labels (e.g. "the study of X is called Y"), analogies to other fields, worked examples, and minor corollaries.
- Soft cap (rising bar): most foundational concepts need roughly 5–8 core components. You are NOT hard-capped at 8, but treat each additional core component past 8 as having a sharply higher bar—only include a 9th, 10th, etc. if omitting it would leave a genuinely broken mental model of the target concept.
- Order core components from most foundational to least foundational.
- In "why", write one concise sentence justifying why this belongs on the target concept in its assigned tier (not on a neighbor concept or in extended).

Grounding rules:
- Every component must cite one exact verbatim quote (at least one full sentence) from a single paragraph in the article, with its paragraphId (e.g. "mwCw").
- Do not paraphrase, shorten with "...", or merge two paragraphs.
- Keep statements concise (1 sentence each) and non-overlapping.`

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    components: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          statement: { type: 'string' },
          why: { type: 'string' },
          kind: { type: 'string', enum: ['identity', 'rule', 'boundary', 'relation'] },
          tier: { type: 'string', enum: ['core', 'extended'] },
          paragraphId: { type: 'string' },
          quote: { type: 'string' },
        },
        required: ['label', 'statement', 'why', 'kind', 'tier', 'paragraphId', 'quote'],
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
- Do not require textbook wording—if the learner captures the idea accurately in their own words, mark it "covered".

For EVERY component (by 0-based index), return:
- "covered": the learner's explanations accurately state or clearly demonstrate this component.
- "partial": the learner touches on the idea, but misses an essential part, qualifier, or gets part of it wrong.
- "uncovered": the learner's explanations do not address this component.`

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
        },
        required: ['index', 'status'],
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

// Load cached components for (node, domain, article revision), or extract and cache them lazily.
export async function ensureComponents(
  node: typeof nodes.$inferSelect,
  domainId: string | null,
): Promise<ComponentRow[]> {
  const title = await nodeArticle(node)
  if (!title) throw new Error('No Wikipedia article linked to this node')
  const sources = await loadSources([title])
  const source = sources[0]
  if (!source) throw new Error('No source article to extract components from')

  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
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
    cached[0].articleRevision === source.revision
  ) {
    return cached
  }

  const domainLine = scope
    ? `Active domain: ${scope.name}${scope.siblings.length ? `\nOther concepts in this domain: ${scope.siblings.join(', ')}` : ''}\n`
    : ''
  const basePrompt = `Target concept: "${node.term}"\n${domainLine}\n${renderSource(source)}`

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
    why: c.why,
    passage: c.passage,
    model: JUDGE_MODEL,
    createdAt,
  }))

  // Replace any stale cached rows for this (node, domain) pair.
  db.delete(components).where(and(eq(components.nodeId, node.id), domainMatch)).run()
  for (const row of rows) db.insert(components).values(row).run()
  return rows
}

// Check which core components of a node are not yet covered by the learner's explanations.
// Returns passage pointers only (no label/statement spoilers).
export async function checkNodeGaps(nodeId: string, domainId: string | null): Promise<GapCheck> {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node) throw new Error('Node not found')

  const own = db
    .select()
    .from(explanations)
    .where(eq(explanations.nodeId, nodeId))
    .orderBy(asc(explanations.createdAt))
    .all()
  if (own.length === 0) throw new Error('Write an explanation before checking for gaps')

  const all = await ensureComponents(node, domainId)
  const core = all.filter((c) => c.tier === 'core')
  if (core.length === 0) return { totalCore: 0, coveredCount: 0, gaps: [] }

  const compList = core.map((c, i) => `[${i}] (${c.kind}) ${c.label}: ${c.statement}`).join('\n')
  const expList = own.map((e, i) => `(${i + 1}) ${e.text}`).join('\n\n')
  const prompt = `Target concept: "${node.term}"

<core_components>
${compList}
</core_components>

<learner_explanations>
${expList}
</learner_explanations>`

  const out = await askAgent<{ results: Array<{ index: number; status: 'covered' | 'partial' | 'uncovered' }> }>(
    COVERAGE_SYSTEM,
    COVERAGE_SCHEMA,
    prompt,
  )

  const statusByIndex = new Map(out.results.map((r) => [r.index, r.status]))
  let coveredCount = 0
  const gaps: GapPassage[] = []
  core.forEach((c, i) => {
    const status = statusByIndex.get(i) ?? 'uncovered'
    if (status === 'covered') {
      coveredCount++
    } else {
      gaps.push({
        componentId: c.id,
        status,
        passage: c.passage as JudgedPassage,
      })
    }
  })

  return { totalCore: core.length, coveredCount, gaps }
}
