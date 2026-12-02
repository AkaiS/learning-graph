// npm run eval:hillclimb -- --prompt evals/source-claims/prompts/v3.txt [options]
//
// Hill-climbing CLI for Concept Component extraction prompts.
// Evaluates a general system prompt against a human-verified golden set (dev / holdout splits),
// enforces anti-overfitting lint gates (no eval-node leakage + word budget), scores Precision/Recall/F1
// via 1-to-1 semantic matching, and logs structured iterations to evals/source-claims/experiments.jsonl.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { parse } from 'node-html-parser'
import { z } from 'zod'
import { normalize } from '../../server/articleText.ts'
import { askAgent, askAgentWithUsage, FAST_MODEL, JUDGE_MODEL, loadSources, locatePassage } from '../../server/judge.ts'
import type { AgentExtraOptions, Source } from '../../server/judge.ts'
import { getArticle } from '../../server/wikipedia.ts'

const DIR = import.meta.dirname
const GOLDEN_DIR = join(DIR, 'golden')
const DEFAULT_GOLDEN = 'v4'
const EXPERIMENTS_PATH = join(DIR, 'experiments.jsonl')
const RUNS_DIR = join(DIR, 'runs')
const CACHE_DIR = join(DIR, 'cache')

const MAX_PROMPT_WORDS = 600

// Domain-specific terms from our golden eval set that a general prompt must never mention.
const EXTRA_FORBIDDEN_TERMS = [
  'net force',
  'coulomb',
  'faraday',
  'ohm',
  'ampere',
  'joule',
  'newton',
  'momentum',
  'watt',
  'volt',
  'electromagnetism',
  'electrostatics',
  'electron',
  'proton',
  'superposition',
  'lorentz',
  'spine',
  'spinal',
  'boolean',
]

type ComponentKind = 'identity' | 'rule' | 'boundary' | 'relation'
type ComponentTier = 'core' | 'extended'
type Split = 'dev' | 'holdout'
const CONTRACTS = ['stage1', 'stage2-atomic', 'e2e-atomic'] as const
type Contract = (typeof CONTRACTS)[number]
const SPLIT_ARGS = ['dev', 'holdout', 'all'] as const
type SplitArg = (typeof SPLIT_ARGS)[number]
const AXES = ['baseline', 'scope-count', 'field-order', 'span-length', 'framing-budget', 'pipeline', 'model-tier', 'link-context', 'archetype-routing', 'domain-scoping'] as const
type Axis = (typeof AXES)[number]
const DECISIONS = ['champion', 'kept', 'reverted', 'inconclusive', 'candidate'] as const
type Decision = (typeof DECISIONS)[number]
const LINK_CONTEXT_MODES = [
  'none',
  'outbound-s1',
  'outbound-s1-tagged',
  'outbound-p1',
  'builds-only',
  'agentic-peek',
  'inbound',
  'outbound-s1+inbound',
  'outbound-s1-tagged+inbound',
  'ctx-v2',
  'ctx-v3',
] as const
type LinkContextMode = (typeof LINK_CONTEXT_MODES)[number]

interface ConceptLinkContext {
  term: string
  articleTitle: string
  outbound: Array<{
    title: string
    source: 'hatnote' | 'lead' | 'frequent'
    firstSentence: string
    firstParagraph: string
    section0: string
    buildsOnTarget: boolean
  }>
  inbound: Array<{ fromTitle: string; snippet: string }>
}

function loadLinkContextCache(goldenVersion: string): Record<string, ConceptLinkContext> | null {
  const path = join(CACHE_DIR, `link-context-${goldenVersion}.json`)
  if (!existsSync(path)) { return null }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- cache written by cache_link_context.mts in ConceptLinkContext shape
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, ConceptLinkContext>
}

function isNoisyOutboundLink(title: string, firstSentence: string): boolean {
  if (/^(orders of magnitude|list of|history of|glossary of|outline of)/i.test(title)) { return true }
  if (/\b(people|language|linguistics|etymology|country|nation|city|century)\b/i.test(firstSentence.slice(0, 120))) { return true }
  return false
}

function isBiographicalSnippet(snippet: string): boolean {
  return /\(\d{1,2}\s+[A-Z][a-z]+\s+\d{4}\s*[–-]|\(\d{4}\s*[–-]\s*\d{4}\)/.test(snippet)
}

function renderLinkContextBlock(ctx: ConceptLinkContext | undefined, mode: LinkContextMode): string {
  if (!ctx || mode === 'none' || mode === 'agentic-peek') { return '' }
  const sections: Array<string> = []
  if (mode === 'ctx-v3') {
    const cleanOut = ctx.outbound.filter((o) => !isNoisyOutboundLink(o.title, o.firstSentence)).slice(0, 20)
    const builds = cleanOut.filter((o) => o.buildsOnTarget)
    const ind = cleanOut.filter((o) => !o.buildsOnTarget)
    if (builds.length > 0 || ind.length > 0) {
      const lines: Array<string> = []
      if (builds.length > 0) {
        lines.push('Downstream/circular links [builds on target -> extended]:')
        for (const o of builds) { lines.push(`- ${o.title} [builds on target]: ${o.firstSentence}`) }
      }
      if (ind.length > 0) {
        lines.push('Independent links [independent -> may be named as ingredients]:')
        for (const o of ind) { lines.push(`- ${o.title} [independent]: ${o.firstSentence}`) }
      }
      sections.push(`<linked_concepts>\n${lines.join('\n')}\n</linked_concepts>`)
    }
    const cleanIn = ctx.inbound.filter((ib) => !isBiographicalSnippet(ib.snippet)).slice(0, 6)
    if (cleanIn.length > 0) {
      const items = cleanIn.map((ib) => `- (${ib.fromTitle}): ${ib.snippet}`)
      sections.push(
        `<inbound_usage>\nHow other Wikipedia articles mention "${ctx.term}" in passing:\n${items.join('\n')}\n</inbound_usage>`,
      )
    }
    if (sections.length === 0) { return '' }
    return `\n\nReference context only (NEVER copy quotes or paragraphIds from below; every quote MUST come verbatim from <article> above):\n${sections.join('\n\n')}`
  }
  if (mode === 'ctx-v2') {
    const cleanOut = ctx.outbound.filter((o) => !isNoisyOutboundLink(o.title, o.firstSentence))
    const builds = cleanOut.filter((o) => o.buildsOnTarget)
    const hatInd = cleanOut.filter((o) => !o.buildsOnTarget && o.source === 'hatnote')
    const leadInd = cleanOut.filter((o) => !o.buildsOnTarget && o.source === 'lead')
    const picked = [...builds.slice(0, 6), ...hatInd.slice(0, 3), ...leadInd.slice(0, 4)].slice(0, 10)
    if (picked.length > 0) {
      const items = picked.map((o) => {
        const tag = o.buildsOnTarget ? '[builds on target]' : '[independent]'
        return `- ${o.title} ${tag}: ${o.firstSentence}`
      })
      sections.push(`<linked_concepts>\n${items.join('\n')}\n</linked_concepts>`)
    }
    const cleanIn = ctx.inbound.filter((ib) => !isBiographicalSnippet(ib.snippet)).slice(0, 4)
    if (cleanIn.length > 0) {
      const items = cleanIn.map((ib) => `- (${ib.fromTitle}): ${ib.snippet}`)
      sections.push(
        `<inbound_usage>\nHow other articles mention "${ctx.term}" in passing:\n${items.join('\n')}\n</inbound_usage>`,
      )
    }
    if (sections.length === 0) { return '' }
    return `\n\nReference context only (NEVER copy quotes or paragraphIds from below; every quote MUST come verbatim from <article> above):\n${sections.join('\n\n')}`
  }
  if (mode === 'builds-only') {
    const downstream = ctx.outbound.filter((o) => o.buildsOnTarget)
    if (downstream.length === 0) { return '' }
    const items = downstream.map((o) => `- ${o.title} [builds on target]: ${o.firstSentence}`)
    return `\n\nReference context only (NEVER copy quotes or paragraphIds from below; every quote MUST come verbatim from <article> above):\n<downstream_links>\n${items.join('\n')}\n</downstream_links>`
  }
  const wantOutbound = mode.startsWith('outbound-')
  const wantInbound = mode === 'inbound' || mode.endsWith('+inbound')
  const tagged = mode.includes('-tagged')
  const useParagraph = mode === 'outbound-p1'

  if (wantOutbound && ctx.outbound.length > 0) {
    const items = ctx.outbound.slice(0, useParagraph ? 15 : 20).map((o) => {
      const tag = tagged ? (o.buildsOnTarget ? ' [builds on target]' : ' [independent]') : ''
      const body = useParagraph ? o.firstParagraph : o.firstSentence
      return `- ${o.title}${tag}: ${body}`
    })
    sections.push(`<linked_concepts>\n${items.join('\n')}\n</linked_concepts>`)
  }
  if (wantInbound && ctx.inbound.length > 0) {
    const items = ctx.inbound.slice(0, 8).map((ib) => `- (${ib.fromTitle}): ${ib.snippet}`)
    sections.push(
      `<inbound_usage>\nHow other Wikipedia articles mention "${ctx.term}" in passing (gauges what a learner needs to know without clicking through):\n${items.join('\n')}\n</inbound_usage>`,
    )
  }
  if (sections.length === 0) { return '' }
  return `\n\nReference context only (NEVER copy quotes or paragraphIds from below; every quote MUST come verbatim from <article> above):\n${sections.join('\n\n')}`
}

function buildPeekLinkOptions(
  ctx: ConceptLinkContext | undefined,
  globalCache: Record<string, ConceptLinkContext> | null,
  targetTerm: string,
) {
  const byTitle = new Map<string, { title: string; firstSentence: string; firstParagraph: string; buildsOnTarget: boolean }>()
  if (globalCache) {
    for (const entry of Object.values(globalCache)) {
      for (const o of entry.outbound) {
        if (!byTitle.has(o.title.toLowerCase())) {
          byTitle.set(o.title.toLowerCase(), {
            title: o.title,
            firstSentence: o.firstSentence,
            firstParagraph: o.firstParagraph,
            buildsOnTarget: false,
          })
        }
      }
    }
  }
  if (ctx) {
    for (const o of ctx.outbound) {
      byTitle.set(o.title.toLowerCase(), {
        title: o.title,
        firstSentence: o.firstSentence,
        firstParagraph: o.firstParagraph,
        buildsOnTarget: o.buildsOnTarget,
      })
    }
  }

  let calls = 0
  const peekedTitles: Array<string> = []
  const targetLower = targetTerm.toLowerCase().trim()

  const peekTool = tool(
    'peek_link',
    'Inspect the Wikipedia lead summary of 1 to 6 linked concepts from the article to check whether each builds on the target concept (circular/downstream) or is an independent prerequisite.',
    {
      titles: z.array(z.string()).min(1).max(6).describe('Wikipedia article titles from (links: ...) or [Main article: ...] to inspect'),
      depth: z.enum(['sentence', 'paragraph']).optional().describe('Return 1st sentence (default) or 1st paragraph'),
    },
    async ({ titles, depth }) => {
      calls++
      const lines: Array<string> = []
      for (const rawTitle of titles.slice(0, 6)) {
        const clean = rawTitle.replaceAll('_', ' ').trim()
        peekedTitles.push(clean)
        const hit = byTitle.get(clean.toLowerCase())
        if (hit) {
          const builds = hit.buildsOnTarget || hit.firstSentence.toLowerCase().includes(targetLower)
          const tag = builds ? '[builds on target]' : '[independent]'
          const body = depth === 'paragraph' ? hit.firstParagraph : hit.firstSentence
          lines.push(`- ${hit.title} ${tag}: ${body}`)
        } else {
          lines.push(`- ${clean}: (not in local lead cache)`)
        }
      }
      return { content: [{ type: 'text' as const, text: lines.join('\n') }] }
    },
    { alwaysLoad: true },
  )

  const server = createSdkMcpServer({
    name: 'wiki',
    version: '1.0.0',
    alwaysLoad: true,
    tools: [peekTool],
  })

  return {
    extraOptions: {
      mcpServers: { wiki: server },
      allowedTools: ['mcp__wiki__peek_link'],
      maxTurns: 10,
    },
    getStats: () => ({ calls, titles: peekedTitles }),
  }
}

function oneOf<T extends string>(values: ReadonlyArray<T>, value: string | null, flag: string): T | null {
  if (value === null) { return null }
  const match = values.find((v) => v === value)
  if (match === undefined) { throw new Error(`${flag} must be one of ${values.join(', ')}; got "${value}"`) }
  return match
}

export interface GoldenComponent {
  label: string
  statement: string
  kind: ComponentKind
  mustInclude?: Array<string>
  paragraphId?: string
  quote?: string
}

export interface GoldenCase {
  term: string
  articleTitle: string
  domain: string | null
  split: Split
  core: Array<GoldenComponent>
}

interface RawComponent {
  label: string
  statement: string
  atomicKnowledge: Array<string>
  subject: string
  why: string
  kind: ComponentKind
  tier: ComponentTier
  paragraphId: string
  quote: string
}

interface MatchOutput {
  pairs: Array<{
    goldenIndex: number
    candidateIndex: number
    missedFacets: Array<string>
    extraAtomic: Array<string>
    note: string
  }>
  splits: Array<{
    goldenIndex: number
    extraCandidateIndices: Array<number>
    note: string
  }>
  merges: Array<{
    candidateIndex: number
    extraGoldenIndices: Array<number>
    note: string
  }>
}

interface FaithfulnessOutput {
  results: Array<{
    index: number
    stmtFaithful: boolean
    atomicFaithful: boolean
    driftNote: string
  }>
}

interface NodeScore {
  term: string
  split: Split
  goldenCount: number
  candidateCoreCount: number
  candidateExtCount: number
  matched: number
  precision: number
  recall: number
  f1: number
  kindMatches: number
  facetsTotal: number
  facetsCovered: number
  extraAtomicCount: number
  missedFacets: Array<{ goldenLabel: string; candidateLabel: string; missing: Array<string> }>
  extraAtomic: Array<{ goldenLabel: string; candidateLabel: string; extra: Array<string> }>
  stmtFaithTotal: number
  stmtFaithPassed: number
  atomicFaithTotal: number
  atomicFaithPassed: number
  unfaithful: Array<{ label: string; statement: string; quote: string; note: string }>
  groundingTotal: number
  groundingPassed: number
  splits: Array<{ goldenLabel: string; extraLabels: Array<string>; note: string }>
  merges: Array<{ candidateLabel: string; extraGoldenLabels: Array<string>; note: string }>
  trueExtra: Array<{ label: string; kind: ComponentKind; statement: string }>
  trueMissed: Array<{ label: string; kind: ComponentKind; statement: string }>
  candidateCore: Array<RawComponent>
  stage1Ms?: number
  criticMs?: number
  stage2Ms?: number
  stage1CostUsd?: number
  criticCostUsd?: number
  stage2CostUsd?: number
  stage1InputTokens?: number
  stage1OutputTokens?: number
  criticInputTokens?: number
  criticOutputTokens?: number
  stage2InputTokens?: number
  stage2OutputTokens?: number
}

interface Stage1ACacheEntry {
  components: Array<RawComponent>
  groundingPassed: number
  stage1Ms: number
  stage1CostUsd: number
  stage1InputTokens: number
  stage1OutputTokens: number
}

interface CriticConfig {
  prompt: string
  model: string
  coreOnly?: boolean
  includeSection?: boolean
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

interface ExperimentEntry {
  timestamp: string
  goldenVersion?: string
  contract?: Contract
  version: string
  parent: string | null
  promptFile: string
  promptWords: number
  model: string
  split: string
  runs: number
  axis?: Axis | null
  linkContext?: LinkContextMode | null
  strategy: string | null
  hypothesis: string | null
  decision: string | null
  note: string | null
  f1: number
  precision: number
  recall: number
  kindAccuracy: number
  facetRecall?: number
  atomicPrecision?: number
  quoteFaithfulness?: number
  stmtFaithfulness?: number
  atomicFaithfulness?: number
  groundingRate: number
  totalSplits: number
  totalMerges: number
  totalExtra: number
  totalMissed: number
  avgLatencyMs?: number
  avgCostUsd?: number
  avgInputTokens?: number
  avgOutputTokens?: number
  perNodeF1: Record<string, number>
  /** Macro F1 of each run, in run order (present when the row was logged after noise-floor support was added). */
  runF1s?: Array<number>
  /** Noise floor: sample SD of `runF1s` (only when runs > 1). */
  noiseFloorSd?: number
  /** Paired per-Concept F1 difference vs. the champion row on the same golden/contract/split. */
  championVersion?: string
  deltaF1VsChampion?: number
  deltaF1Se?: number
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
          atomicKnowledge: { type: 'array', items: { type: 'string' } },
          label: { type: 'string' },
          statement: { type: 'string' },
          subject: { type: 'string' },
          kind: { type: 'string', enum: ['identity', 'rule', 'boundary', 'relation'] },
          tier: { type: 'string', enum: ['core', 'extended'] },
          why: { type: 'string' },
        },
        required: ['paragraphId', 'quote', 'atomicKnowledge', 'label', 'statement', 'subject', 'kind', 'tier', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['components'],
  additionalProperties: false,
}

const EXTRACT_SCHEMA_STAGE1 = {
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
        required: ['paragraphId', 'quote', 'label', 'statement', 'subject', 'kind', 'tier', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['components'],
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

const MATCH_SYSTEM = `You compare a candidate list of "core" Knowledge Statements extracted for a Concept against a human-verified Golden Set of "core" Knowledge Statements.

Your job is STRICT 1-to-1 semantic matching (ignoring minor wording differences) plus Atomic Knowledge recall and precision checking:
1. "pairs": Match each Golden Set Knowledge Statement (by 0-based goldenIndex) to AT MOST ONE candidate Knowledge Statement (by 0-based candidateIndex) that expresses the same core idea. Each goldenIndex may appear at most once in "pairs", and each candidateIndex may appear at most once in "pairs".
   - For each matched pair, check every item listed under that Golden Set item's "mustInclude" Atomic Knowledge against the candidate's "atomicKnowledge" list (semantic equivalence counts; exact wording is not required). Put any missing Atomic Knowledge text into "missedFacets", or [] if all are covered (or none were listed). If a mustInclude idea is absent from the candidate's "atomicKnowledge" list (even if hinted in the prose statement), mark it missing.
   - For each matched pair, ALSO check every item in the candidate's "atomicKnowledge" list against the Golden Set statement and its mustInclude clauses. Flag any candidate atomicKnowledge item that demands something extraneous—such as a memorized multi-digit numerical constant, calendar year/date, application, historical aside, redundant parenthetical list, definition of a prerequisite term, or extra claim beyond the Golden Set (ignoring harmless synonyms or symbol mentions). List each such extra item in "extraAtomic", or [] if the atomicKnowledge list is clean.
2. "splits": If a single Golden Set Knowledge Statement was split into 2 or more candidate Knowledge Statements, put the best-matching candidate in "pairs" and list the remaining candidate indices in "splits" under that goldenIndex.
3. "merges": If a single candidate Knowledge Statement covers 2 or more Golden Set Knowledge Statements, put the best-matching Golden Set item in "pairs" and list the other covered Golden Set indices in "merges" under that candidateIndex.
4. Do NOT force weak matches. If a candidate covers a genuinely different idea (e.g. a downstream Concept or extra law not in the Golden Set), leave it unmatched so it counts as an extra. If a Golden Set idea is absent from candidates, leave it unmatched so it counts as missed.`

const MATCH_SCHEMA = {
  type: 'object',
  properties: {
    pairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          goldenIndex: { type: 'integer' },
          candidateIndex: { type: 'integer' },
          missedFacets: { type: 'array', items: { type: 'string' } },
          extraAtomic: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['goldenIndex', 'candidateIndex', 'missedFacets', 'extraAtomic', 'note'],
        additionalProperties: false,
      },
    },
    splits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          goldenIndex: { type: 'integer' },
          extraCandidateIndices: { type: 'array', items: { type: 'integer' } },
          note: { type: 'string' },
        },
        required: ['goldenIndex', 'extraCandidateIndices', 'note'],
        additionalProperties: false,
      },
    },
    merges: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          candidateIndex: { type: 'integer' },
          extraGoldenIndices: { type: 'array', items: { type: 'integer' } },
          note: { type: 'string' },
        },
        required: ['candidateIndex', 'extraGoldenIndices', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['pairs', 'splits', 'merges'],
  additionalProperties: false,
}

const FAITHFULNESS_SYSTEM = `You audit SEPARATELY whether each extracted component's "statement" and its "atomicKnowledge" items stay strictly within its cited "quote".

For EVERY item (by 0-based index):
- stmtFaithful = true: every substantive claim in "statement" is explicitly supported by "quote" (harmless paraphrasing, compression, or substituting the concept's name for a pronoun like "it" is fine). False if "statement" adds any unsupported fact, formula, symbol, or qualifier outside "quote".
- atomicFaithful = true: every item in "atomicKnowledge" (if any are provided; true if none provided) is explicitly supported by "quote". False if any item in "atomicKnowledge" adds an unsupported fact, formula, symbol, or qualifier outside "quote".
- driftNote: if stmtFaithful or atomicFaithful is false, concisely label which one drifted ([stmt] and/or [atomic]) and name the unsupported claim(s); if both are true, return "".`

const FAITHFULNESS_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          stmtFaithful: { type: 'boolean' },
          atomicFaithful: { type: 'boolean' },
          driftNote: { type: 'string' },
        },
        required: ['index', 'stmtFaithful', 'atomicFaithful', 'driftNote'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
}

const ATOMIC_ONLY_JUDGE_SYSTEM = `You evaluate candidate "atomicKnowledge" lists against Golden Set "mustInclude" clauses for already-aligned Core Knowledge Statements.

For EVERY statement (by 0-based index):
- missedFacets: check every item in Golden "mustInclude" against the candidate's "atomicKnowledge" list (semantic equivalence counts; exact wording is not required). List any missing mustInclude text, or [] if all are covered.
- extraAtomic: check every item in the candidate's "atomicKnowledge" list against the Golden statement and its mustInclude clauses. List any candidate atomicKnowledge item that demands something extraneous (memorized multi-digit constants, calendar years/dates, applications, historical asides, redundant parenthetical lists, prerequisite definitions, or extra claims beyond the Golden statement), or [] if clean.`

const ATOMIC_ONLY_JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          missedFacets: { type: 'array', items: { type: 'string' } },
          extraAtomic: { type: 'array', items: { type: 'string' } },
        },
        required: ['index', 'missedFacets', 'extraAtomic'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
}

function escapeRegex(s: string): string {
  return s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

interface PromptLint {
  ok: boolean
  words: number
  errors: Array<string>
}

function lintPrompt(promptText: string, cases: Array<GoldenCase>): PromptLint {
  const words = promptText.trim().split(/\s+/).filter(Boolean).length
  const errors: Array<string> = []
  if (words > MAX_PROMPT_WORDS) {
    errors.push(`Word budget exceeded: ${words} words (max ${MAX_PROMPT_WORDS})`)
  }

  const forbidden = new Set<string>(EXTRA_FORBIDDEN_TERMS)
  for (const c of cases) {
    forbidden.add(c.term.toLowerCase())
    forbidden.add(c.articleTitle.toLowerCase())
    if (c.domain) { forbidden.add(c.domain.toLowerCase()) }
    // Also ban distinctive multi-char single words from node titles (skipping generic English words).
    const generic = new Set(['and', 'the', 'of', 'in', 'to', 'for', 'with', 'physics', 'field', 'gate', 'fan', 'test'])
    for (const tok of c.term.toLowerCase().split(/[^a-z0-9-]+/)) {
      if (tok.length >= 4 && !generic.has(tok)) { forbidden.add(tok) }
    }
  }

  const lines = promptText.split('\n')
  for (const term of [...forbidden].sort()) {
    const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i')
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        errors.push(`Forbidden eval-set term "${term}" found on line ${i + 1}: "${lines[i].trim().slice(0, 90)}"`)
        break
      }
    }
  }

  return { ok: errors.length === 0, words, errors }
}

interface ArticleMetadata {
  hatnotes: Map<string, Array<string>>
  paragraphLinks: Map<string, Array<string>>
}

function parseArticleMetadata(
  html: string,
  articleTitle: string,
): ArticleMetadata {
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

async function evaluateStage2Node(
  c: GoldenCase,
  atomic: { prompt: string; model: string },
): Promise<NodeScore> {
  const missingQuotes = c.core.filter((g) => !g.quote)
  if (missingQuotes.length > 0) {
    throw new Error(
      `Golden case "${c.term}" is missing verified quotes on ${missingQuotes.length}/${c.core.length} core items (required for --contract stage2-atomic).`,
    )
  }

  const s2Prompt = `Target concept: "${c.term}"\n\n${c.core
    .map((g, i) => `[${i}] (${g.kind}) ${g.label}\n  statement: ${g.statement}\n  quote: "${g.quote}"`)
    .join('\n\n')}`
  const { output: s2Out, usage: s2Usage } = await askAgentWithUsage<{
    items: Array<{ index: number; atomicKnowledge: Array<string> }>
  }>(atomic.prompt, ATOMIC_SCHEMA, s2Prompt, atomic.model)

  const byIdx = new Map(s2Out.items.map((it) => [it.index, it.atomicKnowledge]))
  const candidateCore: Array<RawComponent> = c.core.map((g, i) => ({
    label: g.label,
    statement: g.statement,
    atomicKnowledge: byIdx.get(i) ?? [],
    subject: c.term,
    why: 'Golden core statement',
    kind: g.kind,
    tier: 'core',
    paragraphId: g.paragraphId ?? '',
    quote: g.quote ?? '',
  }))

  const judgePrompt = `Concept: "${c.term}"\n\n${c.core
    .map((g, i) => {
      const req = g.mustInclude?.length ? g.mustInclude.map((f) => `"${f}"`).join(' | ') : '(none)'
      const got = candidateCore[i].atomicKnowledge.length
        ? candidateCore[i].atomicKnowledge.map((a) => `"${a}"`).join(' | ')
        : '(none)'
      return `[${i}] ${g.label}: ${g.statement}\n    golden mustInclude: ${req}\n    candidate atomicKnowledge: ${got}`
    })
    .join('\n\n')}`

  const faithPrompt = candidateCore
    .map((x, i) => `[${i}] ${x.label}\n  statement: ${x.statement}\n  atomicKnowledge: ${x.atomicKnowledge.map((a) => `"${a}"`).join(' | ')}\n  quote: "${x.quote}"`)
    .join('\n\n')

  const [judgeOut, faithOut] = await Promise.all([
    askAgent<{ results: Array<{ index: number; missedFacets: Array<string>; extraAtomic: Array<string> }> }>(
      ATOMIC_ONLY_JUDGE_SYSTEM,
      ATOMIC_ONLY_JUDGE_SCHEMA,
      judgePrompt,
    ),
    candidateCore.length > 0
      ? askAgent<FaithfulnessOutput>(FAITHFULNESS_SYSTEM, FAITHFULNESS_SCHEMA, faithPrompt, FAST_MODEL)
      : Promise.resolve<FaithfulnessOutput>({ results: [] }),
  ])

  const judgeByIdx = new Map(judgeOut.results.map((r) => [r.index, r]))
  let facetsTotal = 0
  let facetsCovered = 0
  let extraAtomicCount = 0
  const missedFacets: NodeScore['missedFacets'] = []
  const extraAtomic: NodeScore['extraAtomic'] = []
  c.core.forEach((g, i) => {
    const r = judgeByIdx.get(i)
    const req = g.mustInclude ?? []
    if (req.length > 0) {
      const missing = (r?.missedFacets ?? []).filter((m) => m.trim().length > 0).slice(0, req.length)
      facetsTotal += req.length
      facetsCovered += Math.max(0, req.length - missing.length)
      if (missing.length > 0) { missedFacets.push({ goldenLabel: g.label, candidateLabel: g.label, missing }) }
    }
    const extras = (r?.extraAtomic ?? []).filter((x) => x.trim().length > 0)
    if (extras.length > 0) {
      extraAtomicCount += extras.length
      extraAtomic.push({ goldenLabel: g.label, candidateLabel: g.label, extra: extras })
    }
  })

  const faithByIdx = new Map(faithOut.results.map((r) => [r.index, r]))
  let atomicFaithPassed = 0
  const unfaithful: NodeScore['unfaithful'] = []
  candidateCore.forEach((x, idx) => {
    const r = faithByIdx.get(idx)
    if (!r || r.atomicFaithful) {
      atomicFaithPassed++
    } else {
      unfaithful.push({
        label: x.label,
        statement: x.statement,
        quote: x.quote,
        note: r.driftNote || '[atomic] Unsupported claim outside quote',
      })
    }
  })

  return {
    term: c.term,
    split: c.split,
    goldenCount: c.core.length,
    candidateCoreCount: candidateCore.length,
    candidateExtCount: 0,
    matched: c.core.length,
    precision: 1,
    recall: 1,
    f1: 1,
    kindMatches: c.core.length,
    facetsTotal,
    facetsCovered,
    extraAtomicCount,
    missedFacets,
    extraAtomic,
    stmtFaithTotal: 0,
    stmtFaithPassed: 0,
    atomicFaithTotal: candidateCore.length,
    atomicFaithPassed,
    unfaithful,
    groundingTotal: candidateCore.length,
    groundingPassed: candidateCore.length,
    splits: [],
    merges: [],
    trueExtra: [],
    trueMissed: [],
    candidateCore,
    stage2Ms: s2Usage.durationMs,
    stage2CostUsd: s2Usage.costUsd,
    stage2InputTokens: s2Usage.inputTokens,
    stage2OutputTokens: s2Usage.outputTokens,
  }
}

async function evaluateNode(
  promptSystem: string,
  c: GoldenCase,
  contract: Contract,
  atomic?: { prompt: string; model: string },
  linkContextBlock = '',
  extraOptions?: AgentExtraOptions,
  critic?: CriticConfig,
  cachedStage1A?: Stage1ACacheEntry,
  onStage1AComplete?: (term: string, entry: Stage1ACacheEntry) => void,
  noDomain = false,
): Promise<NodeScore> {
  if (contract === 'stage2-atomic') {
    if (!atomic) { throw new Error('--atomic-prompt is required for --contract stage2-atomic') }
    return evaluateStage2Node(c, atomic)
  }

  let finalComponents: Array<RawComponent> = []
  let groundingPassed = 0
  let stage1Ms = 0
  let stage1CostUsd = 0
  let stage1InputTokens = 0
  let stage1OutputTokens = 0

  if (cachedStage1A) {
    finalComponents = cachedStage1A.components.map((comp) => ({ ...comp, atomicKnowledge: [...(comp.atomicKnowledge ?? [])] }))
    groundingPassed = cachedStage1A.groundingPassed
    stage1Ms = cachedStage1A.stage1Ms
    stage1CostUsd = cachedStage1A.stage1CostUsd
    stage1InputTokens = cachedStage1A.stage1InputTokens
    stage1OutputTokens = cachedStage1A.stage1OutputTokens
  } else {
    const sources = await loadSources([c.articleTitle])
    const source = sources[0]
    if (!source) { throw new Error(`Article not found/cached for "${c.articleTitle}"`) }
    const rawArticle = await getArticle(source.title)
    const { hatnotes, paragraphLinks } = rawArticle
      ? parseArticleMetadata(rawArticle.html, source.title)
      : { hatnotes: new Map<string, Array<string>>(), paragraphLinks: new Map<string, Array<string>>() }

    const domainLine = !noDomain && c.domain ? `Active domain: ${c.domain}\n` : ''
    const basePrompt = `Target concept: "${c.term}"\n${domainLine}\n${renderSourceWithLinks(source, hatnotes, paragraphLinks)}${linkContextBlock}`

    const schema = contract === 'stage1' || atomic ? EXTRACT_SCHEMA_STAGE1 : EXTRACT_SCHEMA
    let feedback = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      const userMsg = basePrompt + feedback
      const { output: raw, usage } = await askAgentWithUsage<{ components: Array<RawComponent> }>(
        promptSystem,
        schema,
        userMsg,
        JUDGE_MODEL,
        attempt === 0 ? extraOptions : undefined,
      )
      stage1Ms += usage.durationMs
      stage1CostUsd += usage.costUsd
      stage1InputTokens += usage.inputTokens
      stage1OutputTokens += usage.outputTokens
      finalComponents = raw.components.map((comp) => ({ ...comp, atomicKnowledge: comp.atomicKnowledge ?? [] }))
      const bad = finalComponents.filter((comp) => !locatePassage(comp.paragraphId, comp.quote, sources))
      groundingPassed = finalComponents.length - bad.length
      if (bad.length === 0) { break }
      feedback = `\n\nThese quotes were not found verbatim in the article:\n${bad
        .map((b) => `- [${b.paragraphId}] ${b.quote}`)
        .join('\n')}\nCopy each quote character for character from one paragraph.`
    }
    onStage1AComplete?.(c.term, {
      components: finalComponents.map((comp) => ({ ...comp, atomicKnowledge: [...comp.atomicKnowledge] })),
      groundingPassed,
      stage1Ms,
      stage1CostUsd,
      stage1InputTokens,
      stage1OutputTokens,
    })
  }

  let criticMs: number | undefined
  let criticCostUsd: number | undefined
  let criticInputTokens: number | undefined
  let criticOutputTokens: number | undefined
  if (critic && finalComponents.length > 0) {
    const preExtended = critic.coreOnly ? finalComponents.filter((x) => x.tier !== 'core') : []
    const criticPool = critic.coreOnly ? finalComponents.filter((x) => x.tier === 'core') : finalComponents
    if (criticPool.length > 0) {
      const paraSection = new Map<string, string>()
      if (critic.includeSection) {
        const sources = await loadSources([c.articleTitle])
        const source = sources[0]
        if (source) {
          const rawArticle = await getArticle(source.title)
          const { hatnotes } = rawArticle
            ? parseArticleMetadata(rawArticle.html, source.title)
            : { hatnotes: new Map<string, Array<string>>() }
          for (const p of source.paragraphs) {
            const notes = hatnotes.get(p.section)
            const label = p.section ? (notes ? `${p.section} [${notes.join(' | ')}]` : p.section) : 'Lead'
            paraSection.set(p.id, label)
          }
        }
      }
      const domainLine = !noDomain && c.domain ? `Active domain: ${c.domain}\n` : ''
      const criticUserPrompt = `Target concept: "${c.term}"\n${domainLine}\nCandidate statements (${criticPool.length}):\n\n${criticPool
        .map((x, i) => {
          const secStr = critic.includeSection ? ` | section: ${paraSection.get(x.paragraphId) ?? 'Unknown'}` : ''
          return `[${i}] (${x.kind} | subj: ${x.subject}${secStr} | para: ${x.paragraphId}) ${x.label}\n  statement: ${x.statement}\n  quote: "${x.quote}"`
        })
        .join('\n\n')}`
      const { output: criticOut, usage: criticUsage } = await askAgentWithUsage<CriticOutput>(
        critic.prompt,
        CRITIC_SCHEMA,
        criticUserPrompt,
        critic.model,
      )
      criticMs = criticUsage.durationMs
      criticCostUsd = criticUsage.costUsd
      criticInputTokens = criticUsage.inputTokens
      criticOutputTokens = criticUsage.outputTokens

      const byIdx = new Map(criticOut.decisions.map((d) => [d.index, d]))
      const ordered: Array<RawComponent> = []
      const seen = new Set<number>()
      for (const d of criticOut.decisions) {
        if (d.index < 0 || d.index >= criticPool.length || seen.has(d.index)) { continue }
        seen.add(d.index)
        const orig = criticPool[d.index]
        ordered.push({
          ...orig,
          tier: d.tier,
          kind: d.kind,
          statement: d.statement.trim() || orig.statement,
          why: d.why.trim() || orig.why,
        })
      }
      criticPool.forEach((orig, i) => {
        if (!seen.has(i) && !byIdx.has(i)) {
          ordered.push({ ...orig, tier: 'extended' })
        }
      })
      finalComponents = [...ordered, ...preExtended]
    }
  }

  const candidateCore = finalComponents.filter((comp) => comp.tier === 'core')
  const candidateExt = finalComponents.filter((comp) => comp.tier === 'extended')

  let stage2Ms: number | undefined
  let stage2CostUsd: number | undefined
  let stage2InputTokens: number | undefined
  let stage2OutputTokens: number | undefined
  if (atomic && candidateCore.length > 0) {
    const s2Prompt = `Target concept: "${c.term}"\n\n${candidateCore
      .map((x, i) => `[${i}] (${x.kind}) ${x.label}\n  statement: ${x.statement}\n  quote: "${x.quote}"`)
      .join('\n\n')}`
    const { output: s2Out, usage: s2Usage } = await askAgentWithUsage<{
      items: Array<{ index: number; atomicKnowledge: Array<string> }>
    }>(atomic.prompt, ATOMIC_SCHEMA, s2Prompt, atomic.model)
    stage2Ms = s2Usage.durationMs
    stage2CostUsd = s2Usage.costUsd
    stage2InputTokens = s2Usage.inputTokens
    stage2OutputTokens = s2Usage.outputTokens
    const byIdx = new Map(s2Out.items.map((it) => [it.index, it.atomicKnowledge]))
    candidateCore.forEach((x, i) => {
      x.atomicKnowledge = byIdx.get(i) ?? []
    })
  }

  const goldenBlock = c.core
    .map((g, i) => {
      const facets = g.mustInclude?.length ? `\n    mustInclude: ${g.mustInclude.map((f) => `"${f}"`).join(' | ')}` : ''
      return `[${i}] (${g.kind}) ${g.label}: ${g.statement}${facets}`
    })
    .join('\n')
  const candBlock = candidateCore
    .map((x, i) => {
      const atoms = x.atomicKnowledge?.length
        ? `\n    atomicKnowledge: ${x.atomicKnowledge.map((a) => `"${a}"`).join(' | ')}`
        : '\n    atomicKnowledge: (none)'
      return `[${i}] (${x.kind} | subj: ${x.subject}) ${x.label}: ${x.statement}${atoms}`
    })
    .join('\n')

  const matchPrompt = `Concept: "${c.term}"

<golden_core>
${goldenBlock}
</golden_core>

<candidate_core>
${candBlock || '(none)'}
</candidate_core>`

  const faithPrompt = candidateCore
    .map((x, i) => {
      const atoms = x.atomicKnowledge?.length ? `\n  atomicKnowledge: ${x.atomicKnowledge.map((a) => `"${a}"`).join(' | ')}` : ''
      return `[${i}] ${x.label}\n  statement: ${x.statement}${atoms}\n  quote: "${x.quote}"`
    })
    .join('\n\n')

  const [matchOut, faithOut] = await Promise.all([
    askAgent<MatchOutput>(MATCH_SYSTEM, MATCH_SCHEMA, matchPrompt),
    candidateCore.length > 0
      ? askAgent<FaithfulnessOutput>(FAITHFULNESS_SYSTEM, FAITHFULNESS_SCHEMA, faithPrompt, FAST_MODEL)
      : Promise.resolve<FaithfulnessOutput>({ results: [] }),
  ])

  // Enforce strict 1-to-1 uniqueness deterministically.
  const usedGolden = new Set<number>()
  const usedCand = new Set<number>()
  const validPairs: Array<{ goldenIndex: number; candidateIndex: number; missedFacets: Array<string>; extraAtomic: Array<string>; note: string }> = []
  for (const p of matchOut.pairs) {
    if (
      p.goldenIndex >= 0 &&
      p.goldenIndex < c.core.length &&
      p.candidateIndex >= 0 &&
      p.candidateIndex < candidateCore.length &&
      !usedGolden.has(p.goldenIndex) &&
      !usedCand.has(p.candidateIndex)
    ) {
      usedGolden.add(p.goldenIndex)
      usedCand.add(p.candidateIndex)
      validPairs.push(p)
    }
  }

  const splitCandIndices = new Set<number>()
  const splits: NodeScore['splits'] = []
  for (const s of matchOut.splits) {
    if (s.goldenIndex < 0 || s.goldenIndex >= c.core.length) { continue }
    const extras = s.extraCandidateIndices.filter(
      (idx) => idx >= 0 && idx < candidateCore.length && !usedCand.has(idx) && !splitCandIndices.has(idx),
    )
    if (extras.length > 0) {
      for (const idx of extras) { splitCandIndices.add(idx) }
      splits.push({
        goldenLabel: c.core[s.goldenIndex].label,
        extraLabels: extras.map((idx) => candidateCore[idx].label),
        note: s.note,
      })
    }
  }

  const mergeGoldenIndices = new Set<number>()
  const merges: NodeScore['merges'] = []
  for (const m of matchOut.merges) {
    if (m.candidateIndex < 0 || m.candidateIndex >= candidateCore.length) { continue }
    const extras = m.extraGoldenIndices.filter(
      (idx) => idx >= 0 && idx < c.core.length && !usedGolden.has(idx) && !mergeGoldenIndices.has(idx),
    )
    if (extras.length > 0) {
      for (const idx of extras) { mergeGoldenIndices.add(idx) }
      merges.push({
        candidateLabel: candidateCore[m.candidateIndex].label,
        extraGoldenLabels: extras.map((idx) => c.core[idx].label),
        note: m.note,
      })
    }
  }

  const matched = validPairs.length
  const precision = candidateCore.length > 0 ? matched / candidateCore.length : c.core.length === 0 ? 1 : 0
  const recall = c.core.length > 0 ? matched / c.core.length : 1
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0
  const kindMatches = validPairs.filter((p) => candidateCore[p.candidateIndex].kind === c.core[p.goldenIndex].kind).length

  let facetsTotal = 0
  let facetsCovered = 0
  let extraAtomicCount = 0
  const missedFacets: NodeScore['missedFacets'] = []
  const extraAtomic: NodeScore['extraAtomic'] = []
  for (const p of validPairs) {
    const req = c.core[p.goldenIndex].mustInclude ?? []
    if (req.length > 0) {
      const missing = (p.missedFacets ?? []).filter((m) => m.trim().length > 0).slice(0, req.length)
      facetsTotal += req.length
      facetsCovered += Math.max(0, req.length - missing.length)
      if (missing.length > 0) {
        missedFacets.push({
          goldenLabel: c.core[p.goldenIndex].label,
          candidateLabel: candidateCore[p.candidateIndex].label,
          missing,
        })
      }
    }
    const extras = (p.extraAtomic ?? []).filter((x) => x.trim().length > 0)
    if (extras.length > 0) {
      extraAtomicCount += extras.length
      extraAtomic.push({
        goldenLabel: c.core[p.goldenIndex].label,
        candidateLabel: candidateCore[p.candidateIndex].label,
        extra: extras,
      })
    }
  }

  const faithByIdx = new Map(faithOut.results.map((r) => [r.index, r]))
  const stmtFaithTotal = candidateCore.length
  let stmtFaithPassed = 0
  const checkAtomicFaith = contract !== 'stage1'
  const atomicFaithTotal = checkAtomicFaith ? candidateCore.length : 0
  let atomicFaithPassed = 0
  const unfaithful: NodeScore['unfaithful'] = []
  candidateCore.forEach((x, idx) => {
    const r = faithByIdx.get(idx)
    const stmtOk = !r || r.stmtFaithful
    const atomOk = !checkAtomicFaith || !r || r.atomicFaithful
    if (stmtOk) { stmtFaithPassed++ }
    if (checkAtomicFaith && atomOk) { atomicFaithPassed++ }
    if (!stmtOk || !atomOk) {
      unfaithful.push({
        label: x.label,
        statement: x.statement,
        quote: x.quote,
        note: r?.driftNote || 'Unsupported claim outside quote',
      })
    }
  })

  const trueExtra = candidateCore
    .map((x, idx) => ({ x, idx }))
    .filter(({ idx }) => !usedCand.has(idx) && !splitCandIndices.has(idx))
    .map(({ x }) => ({ label: x.label, kind: x.kind, statement: x.statement }))

  const trueMissed = c.core
    .map((g, idx) => ({ g, idx }))
    .filter(({ idx }) => !usedGolden.has(idx) && !mergeGoldenIndices.has(idx))
    .map(({ g }) => ({ label: g.label, kind: g.kind, statement: g.statement }))

  return {
    term: c.term,
    split: c.split,
    goldenCount: c.core.length,
    candidateCoreCount: candidateCore.length,
    candidateExtCount: candidateExt.length,
    matched,
    precision,
    recall,
    f1,
    kindMatches,
    facetsTotal: contract === 'stage1' ? 0 : facetsTotal,
    facetsCovered: contract === 'stage1' ? 0 : facetsCovered,
    extraAtomicCount: contract === 'stage1' ? 0 : extraAtomicCount,
    missedFacets: contract === 'stage1' ? [] : missedFacets,
    extraAtomic: contract === 'stage1' ? [] : extraAtomic,
    stmtFaithTotal,
    stmtFaithPassed,
    atomicFaithTotal,
    atomicFaithPassed,
    unfaithful,
    groundingTotal: finalComponents.length,
    groundingPassed,
    splits,
    merges,
    trueExtra,
    trueMissed,
    candidateCore,
    stage1Ms,
    criticMs,
    stage2Ms,
    stage1CostUsd,
    criticCostUsd,
    stage2CostUsd,
    stage1InputTokens,
    stage1OutputTokens,
    criticInputTokens,
    criticOutputTokens,
    stage2InputTokens,
    stage2OutputTokens,
  }
}

async function runPool<T, R>(items: Array<T>, concurrency: number, fn: (item: T) => Promise<R>): Promise<Array<R>> {
  const results: Array<R> = []
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

function getArg(args: Array<string>, flag: string): string | null {
  const idx = args.indexOf(flag)
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null
}

function printHistory(goldenFilter: string | null, contractFilter: string | null, axisFilter: string | null) {
  if (!existsSync(EXPERIMENTS_PATH)) {
    console.log('No experiments logged yet.')
    return
  }
  const lines = readFileSync(EXPERIMENTS_PATH, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) {
    console.log('No experiments logged yet.')
    return
  }
  const entries = lines
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- experiments.jsonl is written only by this script, from ExperimentEntry values
    .map((l) => JSON.parse(l) as ExperimentEntry)
    .filter((e) => !goldenFilter || (e.goldenVersion ?? 'v1') === goldenFilter)
    .filter((e) => !contractFilter || (e.contract ?? 'legacy') === contractFilter)
    .filter((e) => !axisFilter || e.axis === axisFilter)

  console.log('\nGolden | Contract      | Axis           | Version | Split   | F1    | Prec  | Rec   | AtomR | AtomP | StFth | AtFth | Ground | Lat   | Cost   | Spl/Mrg/Ext/Mis | Decision     | Strategy & Hypothesis')
  console.log('-------+---------------+----------------+---------+---------+-------+-------+-------+-------+-------+-------+-------+--------+-------+--------+-----------------+--------------+----------------------')
  for (const e of entries) {
    const gv = (e.goldenVersion ?? 'v1').padEnd(6)
    const ct = (e.contract ?? 'legacy').padEnd(13)
    const ax = (e.axis ?? '-').padEnd(14)
    const ar = e.facetRecall !== undefined ? `${(e.facetRecall * 100).toFixed(0).padStart(4)}%` : '   - '
    const ap = e.atomicPrecision !== undefined ? `${(e.atomicPrecision * 100).toFixed(0).padStart(4)}%` : '   - '
    const sfVal = e.stmtFaithfulness ?? e.quoteFaithfulness
    const sf = sfVal !== undefined ? `${(sfVal * 100).toFixed(0).padStart(4)}%` : '   - '
    const af = e.atomicFaithfulness !== undefined ? `${(e.atomicFaithfulness * 100).toFixed(0).padStart(4)}%` : '   - '
    const lat = e.avgLatencyMs !== undefined ? `${(e.avgLatencyMs / 1000).toFixed(1).padStart(4)}s` : '  -  '
    const cost = e.avgCostUsd !== undefined ? `$${e.avgCostUsd.toFixed(3)}`.padStart(6) : '   -  '
    const counts = `${e.totalSplits}/${e.totalMerges}/${e.totalExtra}/${e.totalMissed}`
    const strat = [e.strategy ? `[${e.strategy}]` : '', e.hypothesis ?? ''].filter(Boolean).join(' ')
    console.log(
      `${gv} | ${ct} | ${ax} | ${e.version.padEnd(7)} | ${e.split.padEnd(7)} | ${e.f1.toFixed(3)} | ${e.precision.toFixed(3)} | ${e.recall.toFixed(3)} | ${ar} | ${ap} | ${sf} | ${af} | ${(e.groundingRate * 100).toFixed(0).padStart(5)}% | ${lat} | ${cost} | ${counts.padEnd(15)} | ${(e.decision ?? '-').padEnd(12)} | ${strat}`,
    )
    if (e.note) { console.log(`         └─ note: ${e.note}`) }
  }
}

function applyDecision(
  version: string,
  decision: Decision,
  goldenFilter: string | null,
  contractFilter: string | null,
  note: string | null,
) {
  if (!existsSync(EXPERIMENTS_PATH)) {
    console.error('No experiments logged yet.')
    process.exit(1)
  }
  const lines = readFileSync(EXPERIMENTS_PATH, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- experiments.jsonl is written only by this script, from ExperimentEntry values
  const entries = lines.map((l) => JSON.parse(l) as ExperimentEntry)
  const targetGolden = goldenFilter ?? DEFAULT_GOLDEN
  let updated = 0
  let demoted = 0

  for (const e of entries) {
    const gv = e.goldenVersion ?? 'v1'
    const ct = e.contract ?? 'legacy'
    if (gv !== targetGolden) { continue }
    if (contractFilter && ct !== contractFilter) { continue }
    if (e.version === version) {
      e.decision = decision
      if (note !== null) { e.note = note }
      updated++
    } else if (decision === 'champion' && e.decision === 'champion') {
      e.decision = 'kept'
      demoted++
    }
  }

  if (updated === 0) {
    console.error(`No experiment rows matched version="${version}" (golden=${targetGolden}${contractFilter ? `, contract=${contractFilter}` : ''}).`)
    process.exit(1)
  }

  writeFileSync(EXPERIMENTS_PATH, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`)
  console.log(
    `Updated ${updated} row(s) for "${version}" -> decision="${decision}" (golden=${targetGolden}${contractFilter ? `, contract=${contractFilter}` : ''})${demoted > 0 ? `; demoted ${demoted} prior champion row(s) to "kept"` : ''}.`,
  )
}

function avg(arr: Array<number>): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0
}

/** Sample standard deviation (n - 1 denominator); 0 when fewer than 2 values. */
function sampleSd(arr: Array<number>): number {
  if (arr.length < 2) { return 0 }
  const m = avg(arr)
  return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / (arr.length - 1))
}

/** Mean and standard error of the per-Concept F1 difference (candidate − champion) over the Concepts both rows scored. */
function pairedDelta(candidate: Record<string, number>, champion: Record<string, number>): { delta: number; se: number; n: number } | null {
  const diffs = Object.keys(candidate)
    .filter((term) => term in champion)
    .map((term) => candidate[term] - champion[term])
  if (diffs.length < 2) { return null }
  return { delta: avg(diffs), se: sampleSd(diffs) / Math.sqrt(diffs.length), n: diffs.length }
}

/** The champion ledger row for this golden/contract/split. Prefers the row with the most runs, then the latest. */
function findChampion(goldenVersion: string, contract: Contract, split: string): ExperimentEntry | null {
  if (!existsSync(EXPERIMENTS_PATH)) { return null }
  const rows = readFileSync(EXPERIMENTS_PATH, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- experiments.jsonl is written only by this script, from ExperimentEntry values
    .map((l) => JSON.parse(l) as ExperimentEntry)
    .filter((e) => e.decision === 'champion' && (e.goldenVersion ?? 'v1') === goldenVersion && e.contract === contract && e.split === split)
  let best: ExperimentEntry | null = null
  for (const e of rows) {
    if (!best || e.runs >= best.runs) { best = e }
  }
  return best
}

function resolveModelName(raw: string | null, fallback: string): string {
  if (!raw) { return fallback }
  if (raw === 'opus') { return JUDGE_MODEL }
  if (raw === 'sonnet') { return FAST_MODEL }
  return raw
}

async function main() {
  const args = process.argv.slice(2)
  const axisArg = oneOf(AXES, getArg(args, '--axis'), '--axis')
  const decisionArg = oneOf(DECISIONS, getArg(args, '--decision'), '--decision')
  if (args.includes('--history')) {
    printHistory(getArg(args, '--golden'), getArg(args, '--contract'), axisArg)
    return
  }
  const decideVersion = getArg(args, '--decide')
  if (decideVersion) {
    if (!decisionArg) {
      console.error('Usage: npm run eval:hillclimb -- --decide <version> --decision champion|kept|reverted|inconclusive [--golden v3] [--contract e2e-atomic] [--note "..."]')
      process.exit(1)
    }
    applyDecision(decideVersion, decisionArg, getArg(args, '--golden'), oneOf(CONTRACTS, getArg(args, '--contract'), '--contract'), getArg(args, '--note'))
    return
  }

  const atomicPromptPath = getArg(args, '--atomic-prompt')
  const criticPromptPath = getArg(args, '--critic-prompt')
  const fromStage1aPath = getArg(args, '--from-stage1a')
  const saveStage1aPath = getArg(args, '--save-stage1a')
  const promptPath = getArg(args, '--prompt')
  const contractArg = oneOf(CONTRACTS, getArg(args, '--contract'), '--contract')
  const contract: Contract = contractArg ?? (!promptPath && !fromStage1aPath && atomicPromptPath ? 'stage2-atomic' : 'e2e-atomic')
  if (contract !== 'stage2-atomic' && !promptPath && !fromStage1aPath) {
    console.error(
      'Usage: npm run eval:hillclimb -- --prompt <path> [--contract stage1|stage2-atomic|e2e-atomic] [--critic-prompt <path>] [--critic-model sonnet|opus] [--save-stage1a <path>] [--from-stage1a <path>] [--atomic-prompt <path>] [--atomic-model sonnet|opus] [--golden v2|v3] [--split dev|holdout|all] [--axis ...] [--only <term>] [--runs N] [--concurrency N] [--lint-only] [--log ...]',
    )
    console.error('       npm run eval:hillclimb -- --history [--golden v2|v3] [--contract stage1|stage2-atomic|e2e-atomic] [--axis <axis>]')
    console.error('       npm run eval:hillclimb -- --decide <version> --decision champion|kept|reverted|inconclusive [--golden v3] [--contract <contract>] [--note "..."]')
    process.exit(1)
  }
  if (contract === 'stage2-atomic' && !atomicPromptPath) {
    console.error('--atomic-prompt <path> is required when --contract stage2-atomic')
    process.exit(1)
  }

  const goldenVersion = getArg(args, '--golden') ?? DEFAULT_GOLDEN
  const goldenPath = join(GOLDEN_DIR, `${goldenVersion}.json`)
  if (!existsSync(goldenPath)) {
    console.error(`Golden set "${goldenVersion}" not found at ${goldenPath}`)
    process.exit(1)
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- golden sets are checked-in files in the GoldenCase shape
  const cases = JSON.parse(readFileSync(goldenPath, 'utf8')) as Array<GoldenCase>
  let promptText = ''
  let resolvedPrompt = ''
  let promptWords = 0
  if (promptPath) {
    resolvedPrompt = resolve(promptPath)
    promptText = readFileSync(resolvedPrompt, 'utf8')
    const lint = lintPrompt(promptText, cases)
    promptWords = lint.words
    console.log(`Prompt lint (${basename(resolvedPrompt)}, golden=${goldenVersion}): ${lint.words}/${MAX_PROMPT_WORDS} words — ${lint.ok ? 'PASS' : 'FAIL'}`)
    if (!lint.ok) {
      for (const err of lint.errors) { console.error(`  ✗ ${err}`) }
      if (!args.includes('--no-lint')) { process.exit(1) }
    }
  }

  const criticModel = resolveModelName(getArg(args, '--critic-model'), FAST_MODEL)
  let criticConfig: CriticConfig | undefined
  if (criticPromptPath) {
    const resolvedCritic = resolve(criticPromptPath)
    const criticText = readFileSync(resolvedCritic, 'utf8')
    const criticLint = lintPrompt(criticText, cases)
    if (!resolvedPrompt) {
      resolvedPrompt = resolvedCritic
      promptWords = criticLint.words
    }
    console.log(
      `Critic lint (${basename(resolvedCritic)}, golden=${goldenVersion}, model=${criticModel}): ${criticLint.words}/${MAX_PROMPT_WORDS} words — ${criticLint.ok ? 'PASS' : 'FAIL'}`,
    )
    if (!criticLint.ok) {
      for (const err of criticLint.errors) { console.error(`  ✗ ${err}`) }
      if (!args.includes('--no-lint')) { process.exit(1) }
    }
    criticConfig = {
      prompt: criticText,
      model: criticModel,
      coreOnly: args.includes('--critic-core-only'),
      includeSection: args.includes('--critic-section'),
    }
  }

  const atomicModel = resolveModelName(getArg(args, '--atomic-model'), FAST_MODEL)
  let atomicConfig: { prompt: string; model: string } | undefined
  if (atomicPromptPath) {
    const resolvedAtomic = resolve(atomicPromptPath)
    const atomicText = readFileSync(resolvedAtomic, 'utf8')
    const atomicLint = lintPrompt(atomicText, cases)
    if (!resolvedPrompt) {
      resolvedPrompt = resolvedAtomic
      promptWords = atomicLint.words
    }
    console.log(
      `Atomic lint (${basename(resolvedAtomic)}, golden=${goldenVersion}, model=${atomicModel}): ${atomicLint.words}/${MAX_PROMPT_WORDS} words — ${atomicLint.ok ? 'PASS' : 'FAIL'}`,
    )
    if (!atomicLint.ok) {
      for (const err of atomicLint.errors) { console.error(`  ✗ ${err}`) }
      if (!args.includes('--no-lint')) { process.exit(1) }
    }
    atomicConfig = { prompt: atomicText, model: atomicModel }
  }
  if (args.includes('--lint-only')) { return }

  let stage1aCache: Record<string, Stage1ACacheEntry> | null = null
  if (fromStage1aPath) {
    const resolvedCache = resolve(fromStage1aPath)
    if (!existsSync(resolvedCache)) {
      console.error(`Stage 1A cache not found at ${resolvedCache}`)
      process.exit(1)
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- cache written by --save-stage1a in Stage1ACacheEntry shape
    stage1aCache = JSON.parse(readFileSync(resolvedCache, 'utf8')) as Record<string, Stage1ACacheEntry>
    if (!resolvedPrompt) { resolvedPrompt = resolvedCache }
  }
  const savedStage1a: Record<string, Stage1ACacheEntry> = {}

  const splitArg: SplitArg = oneOf(SPLIT_ARGS, getArg(args, '--split'), '--split') ?? 'dev'
  const linkContextMode: LinkContextMode = oneOf(LINK_CONTEXT_MODES, getArg(args, '--link-context'), '--link-context') ?? 'none'
  const linkContextCache = linkContextMode !== 'none' ? loadLinkContextCache(goldenVersion) : null
  if (linkContextMode !== 'none' && !linkContextCache) {
    console.error(`Link context cache not found for golden="${goldenVersion}" at ${join(CACHE_DIR, `link-context-${goldenVersion}.json`)}`)
    process.exit(1)
  }
  const onlyArg = getArg(args, '--only')
  const noDomain = args.includes('--no-domain')
  const runs = Math.max(1, Number(getArg(args, '--runs') ?? '1'))
  const concurrency = Math.max(1, Number(getArg(args, '--concurrency') ?? '4'))

  let selected = cases.filter((c) => splitArg === 'all' || c.split === splitArg)
  if (onlyArg) {
    const queries = onlyArg.split(',').map((q) => q.trim().toLowerCase()).filter(Boolean)
    selected = selected.filter((c) => queries.some((q) => c.term.toLowerCase().includes(q)))
  }
  if (selected.length === 0) {
    console.error('No golden cases matched the filter.')
    process.exit(1)
  }

  const modelParts: Array<string> = []
  if (contract === 'stage2-atomic') {
    modelParts.push(atomicModel)
  } else {
    modelParts.push(fromStage1aPath ? `${JUDGE_MODEL}(cached)` : JUDGE_MODEL)
    if (criticConfig) { modelParts.push(`Critic(${criticConfig.model})`) }
    if (atomicConfig) { modelParts.push(`Stage2(${atomicConfig.model})`) }
  }
  const modelDesc = modelParts.join(' + ')
  const ctxLabel = `${linkContextMode !== 'none' ? `, linkContext=${linkContextMode}` : ''}${noDomain ? ', domain=off' : ''}`
  console.log(`Evaluating ${selected.length} ${splitArg} case(s) (golden=${goldenVersion}, contract=${contract}${ctxLabel}) × ${runs} run(s) with model=${modelDesc} (concurrency=${concurrency})...\n`)

  const allRunScores: Array<Array<NodeScore>> = []
  for (let r = 0; r < runs; r++) {
    if (runs > 1) { console.log(`--- Run ${r + 1}/${runs} ---`) }
    const scores = await runPool(selected, concurrency, async (c) => {
      const ctxBlock = linkContextCache ? renderLinkContextBlock(linkContextCache[c.articleTitle], linkContextMode) : ''
      const peek =
        linkContextMode === 'agentic-peek'
          ? buildPeekLinkOptions(linkContextCache?.[c.articleTitle], linkContextCache, c.term)
          : null
      const cached = stage1aCache ? stage1aCache[c.term] : undefined
      if (stage1aCache && !cached) {
        throw new Error(`Term "${c.term}" not found in --from-stage1a cache (${fromStage1aPath})`)
      }
      const s = await evaluateNode(
        promptText,
        c,
        contract,
        atomicConfig,
        ctxBlock,
        peek?.extraOptions,
        criticConfig,
        cached,
        (term, entry) => {
          savedStage1a[term] = entry
        },
        noDomain,
      )
      const peekStats = peek?.getStats()
      const peekStr = peekStats ? `  peek=${peekStats.calls}(${peekStats.titles.length})` : ''
      const atomStr = s.facetsTotal > 0 ? `  atom=${s.facetsCovered}/${s.facetsTotal}(+${s.extraAtomicCount})` : ''
      const sfStr = s.stmtFaithTotal > 0 ? `  stFth=${s.stmtFaithPassed}/${s.stmtFaithTotal}` : ''
      const afStr = s.atomicFaithTotal > 0 ? `  atFth=${s.atomicFaithPassed}/${s.atomicFaithTotal}` : ''
      console.log(
        `  ${s.term.padEnd(38)} F1=${s.f1.toFixed(2)} (P=${s.precision.toFixed(2)} R=${s.recall.toFixed(2)})  core=${s.candidateCoreCount}/${s.goldenCount}${atomStr}${sfStr}${afStr}  ground=${s.groundingPassed}/${s.groundingTotal}  spl=${s.splits.length} mrg=${s.merges.length} ext=${s.trueExtra.length} mis=${s.trueMissed.length}${peekStr}`,
      )
      return s
    })
    allRunScores.push(scores)
  }

  if (saveStage1aPath && Object.keys(savedStage1a).length > 0) {
    const resolvedSave = resolve(saveStage1aPath)
    mkdirSync(join(resolvedSave, '..'), { recursive: true })
    writeFileSync(resolvedSave, JSON.stringify(savedStage1a, null, 2))
    console.log(`\nSaved Stage 1A cache (${Object.keys(savedStage1a).length} concepts) -> ${resolvedSave}`)
  }

  const flat = allRunScores.flat()

  const macroF1 = avg(flat.map((s) => s.f1))
  const macroP = avg(flat.map((s) => s.precision))
  const macroR = avg(flat.map((s) => s.recall))
  const totalMatched = flat.reduce((a, s) => a + s.matched, 0)
  const totalKindMatches = flat.reduce((a, s) => a + s.kindMatches, 0)
  const kindAccuracy = totalMatched > 0 ? totalKindMatches / totalMatched : 0
  const totalFacetsAll = flat.reduce((a, s) => a + s.facetsTotal, 0)
  const totalFacetsCov = flat.reduce((a, s) => a + s.facetsCovered, 0)
  const totalExtraAtomic = flat.reduce((a, s) => a + s.extraAtomicCount, 0)
  const facetRecall = totalFacetsAll > 0 ? totalFacetsCov / totalFacetsAll : undefined
  const atomicPrecision = totalFacetsCov + totalExtraAtomic > 0 ? totalFacetsCov / (totalFacetsCov + totalExtraAtomic) : undefined
  const totalStmtFaithAll = flat.reduce((a, s) => a + s.stmtFaithTotal, 0)
  const totalStmtFaithPass = flat.reduce((a, s) => a + s.stmtFaithPassed, 0)
  const stmtFaithfulness = totalStmtFaithAll > 0 ? totalStmtFaithPass / totalStmtFaithAll : undefined
  const totalAtomFaithAll = flat.reduce((a, s) => a + s.atomicFaithTotal, 0)
  const totalAtomFaithPass = flat.reduce((a, s) => a + s.atomicFaithPassed, 0)
  const atomicFaithfulness = totalAtomFaithAll > 0 ? totalAtomFaithPass / totalAtomFaithAll : undefined
  const totalGroundPassed = flat.reduce((a, s) => a + s.groundingPassed, 0)
  const totalGroundAll = flat.reduce((a, s) => a + s.groundingTotal, 0)
  const groundingRate = totalGroundAll > 0 ? totalGroundPassed / totalGroundAll : 1
  const totalSplits = flat.reduce((a, s) => a + s.splits.length, 0)
  const totalMerges = flat.reduce((a, s) => a + s.merges.length, 0)
  const totalExtra = flat.reduce((a, s) => a + s.trueExtra.length, 0)
  const totalMissed = flat.reduce((a, s) => a + s.trueMissed.length, 0)

  console.log('\n=== SUMMARY ===')
  console.log(
    `Golden: ${goldenVersion}  |  Contract: ${contract}  |  Macro F1: ${macroF1.toFixed(3)}  |  Precision: ${macroP.toFixed(3)}  |  Recall: ${macroR.toFixed(3)}  |  Kind Acc: ${(kindAccuracy * 100).toFixed(1)}%`,
  )
  const atomicRecStr = facetRecall !== undefined ? `${(facetRecall * 100).toFixed(1)}% (${totalFacetsCov}/${totalFacetsAll})` : 'n/a'
  const atomicPrecStr = atomicPrecision !== undefined ? `${(atomicPrecision * 100).toFixed(1)}% (+${totalExtraAtomic} extra)` : 'n/a'
  const stmtFaithStr = stmtFaithfulness !== undefined ? `${(stmtFaithfulness * 100).toFixed(1)}% (${totalStmtFaithPass}/${totalStmtFaithAll})` : 'n/a'
  const atomFaithStr = atomicFaithfulness !== undefined ? `${(atomicFaithfulness * 100).toFixed(1)}% (${totalAtomFaithPass}/${totalAtomFaithAll})` : 'n/a'
  console.log(
    `Atomic Rec: ${atomicRecStr}  |  Atomic Prec: ${atomicPrecStr}  |  Stmt Faith: ${stmtFaithStr}  |  Atomic Faith: ${atomFaithStr}  |  Grounding: ${(groundingRate * 100).toFixed(1)}%`,
  )
  console.log(`Errors (across ${flat.length} node-runs): splits=${totalSplits}  merges=${totalMerges}  true_extra=${totalExtra}  true_missed=${totalMissed}`)
  const avgS1Ms = avg(flat.map((s) => s.stage1Ms ?? 0))
  const avgS1Cost = avg(flat.map((s) => s.stage1CostUsd ?? 0))
  const avgS1In = avg(flat.map((s) => s.stage1InputTokens ?? 0))
  const avgS1Out = avg(flat.map((s) => s.stage1OutputTokens ?? 0))
  const criticItems = flat.filter((s) => s.criticMs !== undefined)
  const avgCritMs = criticItems.length > 0 ? avg(criticItems.map((s) => s.criticMs ?? 0)) : 0
  const avgCritCost = criticItems.length > 0 ? avg(criticItems.map((s) => s.criticCostUsd ?? 0)) : 0
  const avgCritIn = criticItems.length > 0 ? avg(criticItems.map((s) => s.criticInputTokens ?? 0)) : 0
  const avgCritOut = criticItems.length > 0 ? avg(criticItems.map((s) => s.criticOutputTokens ?? 0)) : 0
  const s2Items = flat.filter((s) => s.stage2Ms !== undefined)
  const avgS2Ms = s2Items.length > 0 ? avg(s2Items.map((s) => s.stage2Ms ?? 0)) : 0
  const avgS2Cost = s2Items.length > 0 ? avg(s2Items.map((s) => s.stage2CostUsd ?? 0)) : 0
  const avgS2In = s2Items.length > 0 ? avg(s2Items.map((s) => s.stage2InputTokens ?? 0)) : 0
  const avgS2Out = s2Items.length > 0 ? avg(s2Items.map((s) => s.stage2OutputTokens ?? 0)) : 0
  const avgTotalMs = avgS1Ms + avgCritMs + avgS2Ms
  const avgTotalCost = avgS1Cost + avgCritCost + avgS2Cost
  const avgTotalIn = avgS1In + avgCritIn + avgS2In
  const avgTotalOut = avgS1Out + avgCritOut + avgS2Out
  if (criticItems.length > 0 || s2Items.length > 0) {
    const parts = [
      `Total=${(avgTotalMs / 1000).toFixed(1)}s $${avgTotalCost.toFixed(4)} (${Math.round(avgTotalIn)} in / ${Math.round(avgTotalOut)} out)`,
      `Stage1A=${(avgS1Ms / 1000).toFixed(1)}s $${avgS1Cost.toFixed(4)}`,
    ]
    if (criticItems.length > 0) { parts.push(`Critic=${(avgCritMs / 1000).toFixed(1)}s $${avgCritCost.toFixed(4)}`) }
    if (s2Items.length > 0) { parts.push(`Stage2=${(avgS2Ms / 1000).toFixed(1)}s $${avgS2Cost.toFixed(4)}`) }
    console.log(`Cost/Latency avg per node: ${parts.join('  |  ')}`)
  } else {
    console.log(
      `Cost/Latency avg per node: ${(avgTotalMs / 1000).toFixed(1)}s  |  $${avgTotalCost.toFixed(4)} (${Math.round(avgTotalIn)} in / ${Math.round(avgTotalOut)} out)`,
    )
  }

  // Noise floor (run-to-run SD of macro F1) and paired per-Concept difference vs. the ledger champion.
  const perNodeF1: Record<string, number> = {}
  for (const c of selected) {
    perNodeF1[c.term] = Number(avg(flat.filter((s) => s.term === c.term).map((s) => s.f1)).toFixed(3))
  }
  const runF1s = allRunScores.map((scores) => Number(avg(scores.map((s) => s.f1)).toFixed(3)))
  const noiseFloorSd = runs > 1 ? Number(sampleSd(runF1s).toFixed(4)) : undefined
  if (noiseFloorSd !== undefined) {
    const perConceptSd = avg(selected.map((c) => sampleSd(flat.filter((s) => s.term === c.term).map((s) => s.f1))))
    console.log(
      `Noise floor (${runs} runs): macro F1 per run = ${runF1s.map((f) => f.toFixed(3)).join(', ')}  |  SD = ${noiseFloorSd.toFixed(3)}  |  range = ${(Math.max(...runF1s) - Math.min(...runF1s)).toFixed(3)}  |  mean per-Concept SD = ${perConceptSd.toFixed(3)}`,
    )
  }
  const versionName = getArg(args, '--version') ?? basename(resolvedPrompt, '.txt')
  const champion = onlyArg ? null : findChampion(goldenVersion, contract, splitArg)
  const vsChampion = champion && champion.version !== versionName ? pairedDelta(perNodeF1, champion.perNodeF1) : null
  if (champion && vsChampion) {
    const conclusive = Math.abs(vsChampion.delta) > 2 * vsChampion.se
    const sign = vsChampion.delta >= 0 ? '+' : ''
    console.log(
      `Δ F1 vs champion "${champion.version}" (paired, n=${vsChampion.n}, champion runs=${champion.runs}): ${sign}${vsChampion.delta.toFixed(3)} ± ${vsChampion.se.toFixed(3)} SE  ->  ${conclusive ? 'outside' : 'INSIDE'} 2 SE${conclusive ? '' : ' (decision should be "inconclusive" unless another metric decides it)'}`,
    )
  }

  // Print detailed error diffs for the last run (only for dev or explicit --only, to keep holdout blind unless requested).
  if (splitArg !== 'holdout' || args.includes('--show-diffs')) {
    const last = allRunScores.at(-1) ?? []
    console.log('\n=== DIFFS ===')
    for (const s of last) {
      if (
        s.splits.length === 0 &&
        s.merges.length === 0 &&
        s.trueExtra.length === 0 &&
        s.trueMissed.length === 0 &&
        s.missedFacets.length === 0 &&
        s.extraAtomic.length === 0 &&
        s.unfaithful.length === 0
      ) {
        continue
      }
      console.log(`\n• ${s.term} (F1=${s.f1.toFixed(2)}, cand=${s.candidateCoreCount}, gold=${s.goldenCount}):`)
      for (const sp of s.splits) { console.log(`    [SPLIT]    golden "${sp.goldenLabel}" -> extra: ${sp.extraLabels.join(', ')} (${sp.note})`) }
      for (const mg of s.merges) { console.log(`    [MERGE]    cand "${mg.candidateLabel}" absorbed golden: ${mg.extraGoldenLabels.join(', ')} (${mg.note})`) }
      for (const ex of s.trueExtra) { console.log(`    [EXTRA]    (${ex.kind}) ${ex.label}: ${ex.statement}`) }
      for (const ms of s.trueMissed) { console.log(`    [MISSED]   (${ms.kind}) ${ms.label}: ${ms.statement}`) }
      for (const mf of s.missedFacets) { console.log(`    [ATOMIC-]  "${mf.goldenLabel}" (cand "${mf.candidateLabel}") missed: ${mf.missing.join('; ')}`) }
      for (const ea of s.extraAtomic) { console.log(`    [ATOMIC+]  "${ea.goldenLabel}" (cand "${ea.candidateLabel}") extra: ${ea.extra.join('; ')}`) }
      for (const uf of s.unfaithful) { console.log(`    [DRIFT]    "${uf.label}": ${uf.note}`) }
    }
  } else {
    console.log('\n(Holdout per-node diffs hidden to prevent overfitting. Pass --show-diffs only for final audit.)')
  }

  // Save full run JSON artifact under evals/source-claims/runs/ (gitignored).
  mkdirSync(RUNS_DIR, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const runFile = join(RUNS_DIR, `hillclimb-${goldenVersion}-${contract}-${basename(resolvedPrompt, '.txt')}-${splitArg}-${stamp}.json`)
  writeFileSync(
    runFile,
    JSON.stringify(
      { goldenVersion, contract, promptPath: resolvedPrompt, split: splitArg, runs, macroF1, macroP, macroR, facetRecall, atomicPrecision, stmtFaithfulness, atomicFaithfulness, allRunScores },
      null,
      2,
    ),
  )
  console.log(`\nSaved detailed run -> ${runFile}`)

  if (args.includes('--log')) {
    const entry: ExperimentEntry = {
      timestamp: new Date().toISOString(),
      goldenVersion,
      contract,
      version: versionName,
      parent: getArg(args, '--parent'),
      promptFile: promptPath ?? atomicPromptPath ?? '',
      promptWords,
      model: modelDesc,
      split: splitArg,
      runs,
      axis: axisArg,
      linkContext: linkContextMode !== 'none' ? linkContextMode : null,
      strategy: getArg(args, '--strategy'),
      hypothesis: getArg(args, '--hypothesis'),
      decision: decisionArg,
      note: getArg(args, '--note'),
      f1: Number(macroF1.toFixed(3)),
      precision: Number(macroP.toFixed(3)),
      recall: Number(macroR.toFixed(3)),
      kindAccuracy: Number(kindAccuracy.toFixed(3)),
      facetRecall: facetRecall === undefined ? undefined : Number(facetRecall.toFixed(3)),
      atomicPrecision: atomicPrecision === undefined ? undefined : Number(atomicPrecision.toFixed(3)),
      stmtFaithfulness: stmtFaithfulness === undefined ? undefined : Number(stmtFaithfulness.toFixed(3)),
      atomicFaithfulness: atomicFaithfulness === undefined ? undefined : Number(atomicFaithfulness.toFixed(3)),
      groundingRate: Number(groundingRate.toFixed(3)),
      totalSplits,
      totalMerges,
      totalExtra,
      totalMissed,
      avgLatencyMs: Math.round(avgTotalMs),
      avgCostUsd: Number(avgTotalCost.toFixed(4)),
      avgInputTokens: Math.round(avgTotalIn),
      avgOutputTokens: Math.round(avgTotalOut),
      perNodeF1,
      runF1s,
      noiseFloorSd,
      championVersion: champion && vsChampion ? champion.version : undefined,
      deltaF1VsChampion: vsChampion ? Number(vsChampion.delta.toFixed(4)) : undefined,
      deltaF1Se: vsChampion ? Number(vsChampion.se.toFixed(4)) : undefined,
    }
    appendFileSync(EXPERIMENTS_PATH, `${JSON.stringify(entry)}\n`)
    console.log(`Logged experiment "${entry.version}" (golden=${goldenVersion}) -> ${EXPERIMENTS_PATH}`)
  }
}

await main()
