// npm run eval:components [--only "Electric charge"] [--no-domain] [--fetch-only] [--refresh]
//
// Phase 0 offline eval for Concept Components (docs/plans/concept-components.md).
// 1. Extracts passage-grounded components (core vs. extended) from cached Wikipedia articles.
// 2. Fetches the corresponding OpenStax University Physics Vol. 2 CNXML section(s).
// 3. Cross-checks Wikipedia core components against the OpenStax section text for
//    support (precision / domain relevance) and missed core ideas (recall).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import type { SourcePassage } from '../../shared/types.ts'
import { db } from '../../server/db.ts'
import { askAgent, JUDGE_MODEL, loadSources, locatePassage, renderSource } from '../../server/judge.ts'
import { domainMembers, domains, nodes } from '../../server/schema.ts'
import { DEFAULT_BOOK, loadSection, renderOpenStaxSection } from './openstax.ts'
import type { OpenStaxSection } from './openstax.ts'

const DIR = import.meta.dirname
const CASES_PATH = join(DIR, 'cases.json')
const RUNS_DIR = join(DIR, 'runs')

interface EvalCase {
  term: string
  articleTitle: string
  domain: string
  openstaxSections: Array<string>
}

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

interface GroundedComponent extends RawComponent {
  passage: SourcePassage | null
}

interface SupportCheck {
  componentIndex: number
  label: string
  status: 'supported' | 'partial' | 'unsupported'
  openstaxQuote: string | null
  note: string
}

interface MissedIdea {
  label: string
  statement: string
  openstaxQuote: string
}

interface CrossCheckResult {
  checks: Array<SupportCheck>
  missed: Array<MissedIdea>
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

const CROSSCHECK_SYSTEM = `You evaluate whether a set of "core" components extracted from Wikipedia matches what an OpenStax textbook section treats as core for the same concept.

Use ONLY the OpenStax section text you are given.

Do two things:
1. For EVERY extracted core component (by 0-based componentIndex), judge whether the OpenStax text supports it:
   - "supported": the OpenStax text states this idea clearly. Include a short verbatim quote from OpenStax.
   - "partial": the OpenStax text touches on it only tangentially or with a different scope. Include the closest quote if any.
   - "unsupported": the OpenStax text does not cover this (e.g., Wikipedia trivia, history, or deeper regime outside this section). Set openstaxQuote to null.
2. List any core ideas about the target concept that the OpenStax section clearly teaches, which are MISSING from the extracted core components. Do not list worked numerical examples, historical anecdotes, or ideas about a different concept. Include a short verbatim quote from OpenStax for each missed idea.`

const CROSSCHECK_SCHEMA = {
  type: 'object',
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          componentIndex: { type: 'integer' },
          label: { type: 'string' },
          status: { type: 'string', enum: ['supported', 'partial', 'unsupported'] },
          openstaxQuote: { type: ['string', 'null'] },
          note: { type: 'string' },
        },
        required: ['componentIndex', 'label', 'status', 'openstaxQuote', 'note'],
        additionalProperties: false,
      },
    },
    missed: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          statement: { type: 'string' },
          openstaxQuote: { type: 'string' },
        },
        required: ['label', 'statement', 'openstaxQuote'],
        additionalProperties: false,
      },
    },
  },
  required: ['checks', 'missed'],
  additionalProperties: false,
}

function domainSiblings(domainName: string): Array<string> {
  const allNodes = db.select().from(nodes).all()
  const byId = new Map(allNodes.map((n) => [n.id, n]))
  const domain = db
    .select()
    .from(domains)
    .all()
    .find((d) => byId.get(d.centerNodeId)?.term.toLowerCase() === domainName.toLowerCase())
  if (!domain) { return [] }
  return db
    .select()
    .from(domainMembers)
    .where(eq(domainMembers.domainId, domain.id))
    .all()
    .map((m) => byId.get(m.nodeId)?.term)
    .filter((t): t is string => !!t)
    .sort()
}

async function extractComponents(c: EvalCase, useDomain: boolean): Promise<Array<GroundedComponent>> {
  const sources = await loadSources([c.articleTitle])
  if (sources.length === 0) { throw new Error(`No cached Wikipedia article found for "${c.articleTitle}"`) }

  const siblings = useDomain ? domainSiblings(c.domain).filter((t) => t.toLowerCase() !== c.term.toLowerCase()) : []
  const domainLine = useDomain
    ? `Active domain: ${c.domain}${siblings.length ? `\nOther concepts in this domain: ${siblings.join(', ')}` : ''}\n`
    : ''

  const basePrompt = `Target concept: "${c.term}"\n${domainLine}\n${sources.map(renderSource).join('\n\n')}`

  let feedback = ''
  let last: Array<GroundedComponent> = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await askAgent<{ components: Array<RawComponent> }>(EXTRACT_SYSTEM, EXTRACT_SCHEMA, basePrompt + feedback)
    last = raw.components.map((comp) => ({
      ...comp,
      passage: locatePassage(comp.paragraphId, comp.quote, sources),
    }))
    const bad = last.filter((x) => !x.passage)
    if (bad.length === 0) { return last }
    feedback = `\n\nThese quotes were not found verbatim in the article:\n${bad
      .map((b) => `- [${b.paragraphId}] ${b.quote}`)
      .join('\n')}\nCopy each quote character for character from one paragraph.`
  }
  return last
}

async function crossCheck(
  c: EvalCase,
  coreComponents: Array<GroundedComponent>,
  openstax: Array<OpenStaxSection>,
): Promise<CrossCheckResult> {
  const listed = coreComponents
    .map((comp, i) => `[${i}] (${comp.kind}) ${comp.label}: ${comp.statement}`)
    .join('\n')
  const prompt = `Target concept: "${c.term}" (domain: ${c.domain})

<wikipedia_core_components>
${listed}
</wikipedia_core_components>

${openstax.map((s) => renderOpenStaxSection(s)).join('\n\n')}`

  return askAgent<CrossCheckResult>(CROSSCHECK_SYSTEM, CROSSCHECK_SCHEMA, prompt)
}

async function main() {
  const args = process.argv.slice(2)
  const useDomain = !args.includes('--no-domain')
  const fetchOnly = args.includes('--fetch-only')
  const refresh = args.includes('--refresh')
  const onlyIdx = args.indexOf('--only')
  const only = onlyIdx >= 0 ? args[onlyIdx + 1]?.toLowerCase() : null

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the case file is checked in, in the EvalCase shape
  const allCases = JSON.parse(readFileSync(CASES_PATH, 'utf8')) as Array<EvalCase>
  const filters = only ? only.split(',').map((s) => s.trim()).filter(Boolean) : []
  const cases = filters.length
    ? allCases.filter((c) => filters.some((f) => c.term.toLowerCase().includes(f)))
    : allCases
  if (cases.length === 0) {
    console.error(`No eval cases matched "${only}".`)
    process.exit(1)
  }

  console.log(
    `Component extraction eval (${cases.length} case${cases.length === 1 ? '' : 's'}, domain=${useDomain ? 'on' : 'off'}, model=${JUDGE_MODEL})\n`,
  )

  const results = []
  let totalExtracted = 0
  let totalGrounded = 0
  let totalCore = 0
  let totalSupported = 0
  let totalPartial = 0
  let totalUnsupported = 0
  let totalMissed = 0

  for (const c of cases) {
    const openstax = await Promise.all(c.openstaxSections.map((s) => loadSection(s, DEFAULT_BOOK, refresh)))
    const secLabel = openstax.map((s) => `§${s.sectionNumber} ${s.title} (${s.paragraphs.length} paras)`).join(', ')

    if (fetchOnly) {
      console.log(`✓ ${c.term} — OpenStax ${secLabel}`)
      continue
    }

    process.stdout.write(`Running ${c.term}… `)
    const components = await extractComponents(c, useDomain)
    const core = components.filter((x) => x.tier === 'core')
    const extended = components.filter((x) => x.tier === 'extended')
    const grounded = components.filter((x) => x.passage !== null).length
    const check = await crossCheck(c, core, openstax)

    const supported = check.checks.filter((x) => x.status === 'supported').length
    const partial = check.checks.filter((x) => x.status === 'partial').length
    const unsupported = check.checks.filter((x) => x.status === 'unsupported').length

    totalExtracted += components.length
    totalGrounded += grounded
    totalCore += core.length
    totalSupported += supported
    totalPartial += partial
    totalUnsupported += unsupported
    totalMissed += check.missed.length

    console.log('done')
    console.log(`\n${c.term} (${c.domain}) — OpenStax ${secLabel}`)
    console.log(
      `  Extracted: ${core.length} core, ${extended.length} extended (${grounded}/${components.length} grounded in Wikipedia)`,
    )
    console.log(
      `  OpenStax check: ${supported} supported, ${partial} partial, ${unsupported} unsupported | ${check.missed.length} missed from OpenStax`,
    )
    for (const ch of check.checks) {
      const icon = ch.status === 'supported' ? '✓' : ch.status === 'partial' ? '~' : '✗'
      const comp = core[ch.componentIndex]
      const gFlag = comp && !comp.passage ? ' [UNGROUNDED]' : ''
      console.log(`    ${icon} [${ch.componentIndex}] ${ch.label}${gFlag} — ${ch.note}`)
    }
    for (const m of check.missed) {
      console.log(`    + MISSED: ${m.label} — ${m.statement}`)
    }
    console.log('')

    results.push({
      case: c,
      openstax: openstax.map((s) => ({ sectionNumber: s.sectionNumber, title: s.title, moduleId: s.moduleId })),
      components,
      crossCheck: check,
    })
  }

  if (fetchOnly) { return }

  const groundingPct = totalExtracted ? Math.round((100 * totalGrounded) / totalExtracted) : 0
  const supportPct = totalCore ? Math.round((100 * totalSupported) / totalCore) : 0
  const looseSupportPct = totalCore ? Math.round((100 * (totalSupported + totalPartial)) / totalCore) : 0

  console.log('--- Summary ---')
  console.log(`Wikipedia grounding: ${totalGrounded}/${totalExtracted} (${groundingPct}%)`)
  console.log(
    `OpenStax support on core: ${totalSupported}/${totalCore} supported (${supportPct}%), ${totalSupported + totalPartial}/${totalCore} incl. partial (${looseSupportPct}%), ${totalUnsupported} unsupported`,
  )
  console.log(`Missed OpenStax core ideas: ${totalMissed}`)

  mkdirSync(RUNS_DIR, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const outPath = join(RUNS_DIR, `${stamp}${useDomain ? '' : '-nodomain'}.json`)
  writeFileSync(
    outPath,
    JSON.stringify({ createdAt: new Date().toISOString(), model: JUDGE_MODEL, useDomain, results }, null, 2),
    'utf8',
  )
  console.log(`\nSaved full run to ${outPath}`)
}

await main()
