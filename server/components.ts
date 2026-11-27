import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { warning } from '@pydantic/logfire-node'
import { parse } from 'node-html-parser'
import { errorMessage } from '../shared/errorMessage.ts'
import type { GapCheck, GapPassage, JudgedPassage } from '../shared/types.ts'
import { normalize } from './articleText.ts'
import { db } from './db.ts'
import { askAgent, FAST_MODEL, JUDGE_MODEL, loadSources, locatePassage } from './judge.ts'
import type { Source } from './judge.ts'
import { components, domainMembers, domains, explanations, nodes } from './schema.ts'
import { nodeArticle } from './sources.ts'
import { getArticle } from './wikipedia.ts'

// Bumped when the extraction contract changes so cached rows refresh automatically.
const EXTRACT_MODEL_TAG = `${JUDGE_MODEL}:v41-c2-sonnet+a2`

type ComponentKind = 'identity' | 'rule' | 'boundary' | 'relation'
type ComponentTier = 'core' | 'extended'

interface RawComponent {
  paragraphId: string
  quote: string
  atomicKnowledge?: Array<string>
  label: string
  statement: string
  subject: string
  kind: ComponentKind
  tier: ComponentTier
  why: string
}

interface CriticOutput {
  decisions: Array<{
    index: number
    tier: ComponentTier
    kind: ComponentKind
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

// Stage 1A (Opus): Cohesive bounded-recall extraction (evals/components/prompts/v41-1a.txt).
const EXTRACT_SYSTEM = `You extract a complete, cohesive candidate set of foundational knowledge statements about a target concept from a Wikipedia article. A downstream critic will make the final core-vs-extended cut, so your job is high-recall, zero-fragmentation extraction using ONLY the provided article text.

Purpose ("Don't Need to Click the Link" test):
Capture every distinct conceptual building block a learner could plausibly need about the target concept itself so that when they encounter it in another article, they understand what it is, how it behaves, and when it applies—without pausing to click its link.

Classify each candidate:
- subject: the single concept being defined or characterized (target or linked).
- kind:
  - "identity": what the concept is, its defining property, unit, or qualitative behavior
  - "rule": intrinsic quantitative law, mechanism, scaling/combination rule, or invariance rule
  - "boundary": a scope limit, edge case, or misconception preventing misapplication (NOT a subtype taxonomy or neighbor comparison)
  - "relation": how the concept connects to, causes, or is used by another named concept
- tier ("core" vs. "extended"):
  Paragraphs list linked articles in (links: ...) and delegated sections list [Main article: ...].
  - Put every plausible foundational statement about the target concept itself in "core"—err slightly toward inclusion on borderline intrinsic laws, mechanisms, identities, or boundaries so the downstream critic can arbitrate.
  - Still keep obvious non-core material out of "core" (put in "extended" or omit): clear downstream subtypes/taxonomies ("A Y is a [target] that..."), history/etymology, applications, worked examples, fine internal anatomy of linked concepts, and "relation" statements. When an Active domain is given, keep other-domain regimes in "extended".

Cohesion & Bounded Recall (anti-fragmentation):
- One cohesive idea = one candidate statement. Keep paired halves (mechanism + effect, two structural parts, a tradeoff's two sides, or a law + its defining equation) together in a single 1–2 sentence quote—NEVER fracture one cohesive idea into tiny sub-statements.
- Separate genuinely distinct ideas in different paragraphs—never merge across paragraphs.
- Match conceptual scope without padding: typically 3–5 cohesive candidates for a narrow or single-purpose concept, up to 6–8 for a broad multifaceted concept. Never split one idea just to produce more items.
- Order candidates from most to least foundational. In "why", write one concise sentence justifying why it is foundational or extended.

Quote-First Grounding (quote -> statement):
- FIRST, copy 1–2 adjacent full sentences verbatim from one paragraph with its paragraphId (e.g. "mwCw")—include a second sentence when it completes a contrast, tradeoff, or defining equation. Copy ONLY from paragraph text, NEVER "(links: ...)". No paraphrasing, "...", or merging paragraphs.
- SECOND, write one concise "statement" distilling ONLY what is literally in "quote"—NEVER add any claim, name, formula, symbol, or generalization outside "quote", and preserve its exact scope qualifiers.`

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

// Stage 1B (Sonnet): Skeptical precision critic over Stage 1A's full contrastive pool (evals/components/prompts/critic-v2.txt).
const CRITIC_SYSTEM = `You are a skeptical precision critic auditing a pool of candidate knowledge statements extracted for a target concept. You see ONLY the candidates and their verbatim source quotes—use ONLY those quotes, never outside knowledge.

Core Principle — Default "extended", Earn Your Way Into "core":
Every candidate starts in "extended". Promote a candidate to "core" ONLY if removing it would leave a learner genuinely unable to follow the target concept when they encounter it in another article without clicking its link. Being true, standard, or textbook-interesting is NOT enough for "core".

What earns "core":
- The introductory conceptual definition of what the target concept is, its primary defining property or unit, its central intrinsic law/mechanism/combination rule, and any critical scope boundary or misconception that prevents misapplying it.
- Tightly coupled concepts may be named for their role without unpacking their internal machinery (e.g., on "Vaccination", adaptive immune memory is core; T-cell receptor biochemistry is extended).

What stays "extended" (be strict):
1. Circular dependencies & downstream subtypes: statements defining or classifying a named subtype, taxonomy branch, or specific case that builds on the target (e.g., on "Vaccination", "mRNA vaccine" or "live vs. inactivated" is extended).
2. Deeper formalisms & specialized regimes: higher-level theoretical frameworks, quantum/relativistic/advanced mathematical reformulations, derivations, or idealized/secondary regimes beyond the introductory level.
3. Internal sub-step machinery & fine anatomy: multi-step sub-pathways, named intermediate complexes, cellular/structural sites, or fine sub-parts that belong on their own nodes.
4. Corollaries, problem-solving tricks & meta-facts: special cases (e.g., zero-sum equilibrium), component-splitting techniques, arbitrary naming/sign conventions, catalog facts ("one of N base units"), neighbor comparisons, applications, history, examples, and "relation" statements.
5. Other-domain regimes when an Active domain is given.
6. Splits & overlap: each "core" statement must own a distinct cohesive idea. If two candidates overlap or split one idea (especially sharing a paragraphId), keep only the fuller, cleaner one in "core" and leave the rest "extended".

Minimalist Scope Calibration (no hard cap, no padding):
- A narrow unit, ratio, or single-purpose concept typically needs only 2–3 core statements; most concepts need 3–5; keep 6+ only if every single item is an irreducible, non-overlapping law or boundary that fails the click-link test if dropped.

Final Checks on Every Item:
- Verify "kind": "identity" (what it is, defining property, unit, qualitative behavior), "rule" (intrinsic law, mechanism, scaling/combination rule), "boundary" (strictly a scope limit, edge case, or misconception—NOT a subtype or comparison), "relation" (always "extended").
- Enforce quote faithfulness: check every "core" statement against its "quote". If "statement" adds any claim, name, formula, symbol, or generalization not literally in "quote", rewrite "statement" concisely so it stays 100% within "quote" and preserves exact scope qualifiers.

Return a decision for EVERY candidate index, ordered most to least foundational (all "core" first). In "why", give one concise sentence justifying your tier.`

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

// Stage 2 (Sonnet): Atomic Knowledge distillation on surviving core items (evals/components/prompts/atomic-v2.txt).
const ATOMIC_SYSTEM = `You are helping a teacher build a fair, conceptual Gap Check for a learner studying a Concept. Given each Core Knowledge Statement and its verbatim Grounding Span ("quote"), distill its **atomicKnowledge**: the minimum set of short, independent, binary-gradable propositions (~5–12 words each, one subject–predicate claim) a learner must express in their own words to prove they grasp that statement.

Purpose & Affirmative Rubric:
- **True atomic clauses:** Break multi-claim statements into crisp, independent ~5–12 word propositions (typically 1–3) rather than echoing a long compound sentence verbatim.
- **Conceptual & load-bearing:** Keep the core definition, mechanism, direction, boundary, or primary equation that downstream Concepts depend on.
- **Fair to a learner:** Ask yourself, "If a student genuinely understands this Concept in their own words, would a good teacher mark them incomplete for leaving this clause out?" Keep only clauses where the answer is yes. Omit dates, historical origin, memorized multi-digit constants, naming aliases, examples, and agency/material trivia.
- **Complete on paired ideas:** When a statement expresses a paired contrast, tradeoff, dual definition, or law + primary formula supported by "quote", capture each half as its own crisp clause.
- **Strictly grounded:** Every claim, symbol, qualifier, and equation in "atomicKnowledge" must be literally supported by "quote"—never generalize past the quote's scope qualifiers.

Contrastive Examples:

Example 1 (measurement / scale):
  statement: "The Beaufort scale estimates wind speed from observed sea or land conditions."
  quote: "Devised in 1805 by Francis Beaufort, the Beaufort scale empirically relates wind speed to observed conditions at sea or on land, divided into 13 numbered levels."
  Good atomicKnowledge: ["Beaufort scale relates wind speed to observed conditions", "Applies to observations at sea or on land"]
  Too pedantic (avoid): adding year 1805, inventor name Francis Beaufort, or "13 numbered levels".

Example 2 (paired mechanism):
  statement: "Vaccination exposes the immune system to a weakened or harmless antigen so it builds memory for faster future defense."
  quote: "Vaccination introduces a weakened or harmless form of a pathogen's antigen, training adaptive immune memory to mount a faster, stronger response upon real infection."
  Good atomicKnowledge: ["Introduces a weakened or harmless antigen", "Trains adaptive immune memory for faster, stronger future response"]
  Too thin (avoid): dropping either the harmless-antigen mechanism or the faster future immune response.`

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

type ComponentRow = typeof components.$inferSelect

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

// Deduplicate concurrent extractions and cache recent gap checks in memory so
// background prefetching (on node creation / explanation save) makes "I understand this" instant.
const inflightExtract = new Map<string, Promise<Array<ComponentRow>>>()
const coverageCache = new Map<string, { fingerprint: string; result: GapCheck }>()
const inflightCoverage = new Map<string, { fingerprint: string; promise: Promise<GapCheck> }>()

function slotKey(nodeId: string, effectiveDomainId: string | null) {
  return `${nodeId}:${effectiveDomainId ?? ''}`
}

function coverageFingerprint(core: Array<ComponentRow>, own: Array<{ id: string; text: string }>) {
  const cKey = core.map((c) => c.id).join(',')
  const eKey = own.map((e) => `${e.id}:${e.text}`).join('\u0000')
  return `${cKey}::${eKey}`
}

export function invalidateCoverage(nodeId: string) {
  const prefix = `${nodeId}:`
  for (const k of coverageCache.keys()) { if (k.startsWith(prefix)) { coverageCache.delete(k) } }
  for (const k of inflightCoverage.keys()) { if (k.startsWith(prefix)) { inflightCoverage.delete(k) } }
}

// Load cached components for (node, domain, article revision), or extract and cache them.
export async function ensureComponents(
  node: typeof nodes.$inferSelect,
  domainId: string | null,
): Promise<Array<ComponentRow>> {
  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
  const key = slotKey(node.id, effectiveDomainId)
  const existing = inflightExtract.get(key)
  if (existing) { return existing }

  const run = extractOrLoadComponents(node, effectiveDomainId, scope).finally(() => {
    inflightExtract.delete(key)
  })
  inflightExtract.set(key, run)
  return run
}

async function extractOrLoadComponents(
  node: typeof nodes.$inferSelect,
  effectiveDomainId: string | null,
  scope: { name: string; siblings: Array<string> } | null,
): Promise<Array<ComponentRow>> {
  const title = await nodeArticle(node)
  if (!title) { throw new Error('No Wikipedia article linked to this node') }
  const sources = await loadSources([title])
  const source = sources[0]
  if (!source) { throw new Error('No source article to extract components from') }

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
    : { hatnotes: new Map<string, Array<string>>(), paragraphLinks: new Map<string, Array<string>>() }
  const domainLine = scope
    ? `Active domain: ${scope.name}${scope.siblings.length ? `\nOther concepts in this domain: ${scope.siblings.join(', ')}` : ''}\n`
    : ''
  const basePrompt = `Target concept: "${node.term}"\n${domainLine}\n${renderSourceWithLinks(source, hatnotes, paragraphLinks)}`

  let feedback = ''
  let grounded: Array<RawComponent & { passage: JudgedPassage }> = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await askAgent<{ components: Array<RawComponent> }>(EXTRACT_SYSTEM, EXTRACT_SCHEMA, basePrompt + feedback)
    const checked = raw.components.map((c) => ({ ...c, passage: locatePassage(c.paragraphId, c.quote, sources) }))
    const bad = checked.filter((c) => !c.passage)
    grounded = checked.filter((c): c is RawComponent & { passage: JudgedPassage } => !!c.passage)
    if (bad.length === 0) { break }
    feedback = `\n\nThese quotes were not found verbatim in the article:\n${bad
      .map((b) => `- [${b.paragraphId}] ${b.quote}`)
      .join('\n')}\nCopy each quote character for character from one paragraph.`
  }

  if (grounded.length === 0) { throw new Error('Could not extract grounded components from the article') }

  // Stage 1B (Sonnet): Precision Critic audits the full contrastive candidate pool without initial_tier/why bias.
  const criticDomainLine = scope ? `Active domain: ${scope.name}\n` : ''
  const criticPrompt = `Target concept: "${node.term}"\n${criticDomainLine}\nCandidate statements (${grounded.length}):\n\n${grounded
    .map(
      (x, i) =>
        `[${i}] (${x.kind} | subj: ${x.subject} | para: ${x.paragraphId}) ${x.label}\n  statement: ${x.statement}\n  quote: "${x.quote}"`,
    )
    .join('\n\n')}`
  const criticOut = await askAgent<CriticOutput>(CRITIC_SYSTEM, CRITIC_SCHEMA, criticPrompt, FAST_MODEL)
  const ordered: Array<RawComponent & { passage: JudgedPassage }> = []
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
    const atomicPrompt = `Target concept: "${node.term}"\n\n${coreItems
      .map((x, i) => `[${i}] (${x.kind}) ${x.label}\n  statement: ${x.statement}\n  quote: "${x.quote}"`)
      .join('\n\n')}`
    const atomicOut = await askAgent<AtomicOutput>(ATOMIC_SYSTEM, ATOMIC_SCHEMA, atomicPrompt, FAST_MODEL)
    const byIdx = new Map(atomicOut.items.map((it) => [it.index, it.atomicKnowledge]))
    coreItems.forEach((x, i) => {
      x.atomicKnowledge = byIdx.get(i) ?? []
    })
  }

  const createdAt = new Date().toISOString()
  const rows: Array<ComponentRow> = ordered.map((c, rank) => ({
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
  for (const row of rows) { db.insert(components).values(row).run() }
  invalidateCoverage(node.id)
  return rows
}

// Check which core components of a node are not yet covered by the learner's explanations.
// Returns passage pointers (and an on-demand non-spoiler hint for partial gaps).
export async function checkNodeGaps(nodeId: string, domainId: string | null): Promise<GapCheck> {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node) { throw new Error('Node not found') }

  const own = db
    .select()
    .from(explanations)
    .where(eq(explanations.nodeId, nodeId))
    .orderBy(asc(explanations.createdAt))
    .all()
  if (own.length === 0) { throw new Error('Write a note before checking for gaps') }

  const scope = domainContext(domainId, node.id)
  const effectiveDomainId = scope ? domainId : null
  const key = slotKey(node.id, effectiveDomainId)

  const all = await ensureComponents(node, effectiveDomainId)
  const core = all.filter((c) => c.tier === 'core')
  if (core.length === 0) { return { totalCore: 0, coveredCount: 0, gaps: [] } }

  const fp = coverageFingerprint(core, own)
  const cached = coverageCache.get(key)
  if (cached && cached.fingerprint === fp) { return cached.result }

  const pending = inflightCoverage.get(key)
  if (pending && pending.fingerprint === fp) { return pending.promise }

  const compList = core
    .map((c, i) => {
      const { quote } = c.passage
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
    const gaps: Array<GapPassage> = []
    core.forEach((c, i) => {
      const entry = resultByIndex.get(i)
      const status = entry?.status ?? 'uncovered'
      if (status === 'covered') {
        coveredCount++
      } else {
        const hint = status === 'partial' && entry?.hint?.trim() ? entry.hint.trim() : undefined
        const gap: GapPassage = { componentId: c.id, status, passage: c.passage }
        if (hint) { gap.hint = hint }
        gaps.push(gap)
      }
    })

    const result: GapCheck = { totalCore: core.length, coveredCount, gaps }
    coverageCache.set(key, { fingerprint: fp, result })
    return result
  })().finally(() => {
    if (inflightCoverage.get(key)?.fingerprint === fp) { inflightCoverage.delete(key) }
  })

  inflightCoverage.set(key, { fingerprint: fp, promise: run })
  return run
}

// Best-effort background extraction when a node gets an article.
export function prefetchComponents(nodeId: string, domainId: string | null): void {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node?.articleTitle) { return }
  void ensureComponents(node, domainId).catch((error: unknown) => {
    warning('[components] background extract failed for "{term}": {error}', { term: node.term, error: errorMessage(error) })
  })
}

// Best-effort background coverage check when an explanation is added/changed.
export function prefetchGapCheck(nodeId: string, domainId: string | null): void {
  void checkNodeGaps(nodeId, domainId).catch((error: unknown) => {
    warning('[components] background gap check failed for {nodeId}: {error}', { nodeId, error: errorMessage(error) })
  })
}
