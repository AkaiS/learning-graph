import { query } from '@anthropic-ai/claude-agent-sdk'
import * as logfire from '@pydantic/logfire-node'
import type { JudgedPassage, Verdict } from '../shared/types.ts'
import { articleParagraphs, normalize, type Paragraph } from './articleText.ts'
import { getArticle } from './wikipedia.ts'

// Runs through the Claude Agent SDK on the local Claude Code login (see AGENTS.md).
export const JUDGE_MODEL = 'claude-opus-5-5'
export const FAST_MODEL = 'sonnet'

// Per-article cap so a long article cannot crowd out the others.
const MAX_ARTICLE_CHARS = 60_000

const SYSTEM_PROMPT = `You check a learner's statement against source articles.

Decide using only the article text you are given, not your own knowledge. The learner will judge for themselves from the passages you pick, so the passages are the whole of your answer: do not explain your verdict anywhere.

Verdicts:
- correct: the articles support everything the statement claims.
- partially_correct: part of the statement is supported, and part is wrong, overstated, or missing a qualifier that changes its meaning.
- incorrect: the articles contradict the statement's central claim.
- not_addressed: the articles do not say enough to decide.

Passages:
- Give 1 to 3 passages. Each one copies text exactly, character for character, from a single paragraph, and names that paragraph's id (for example "mwCw").
- Copy at least one full sentence. Do not paraphrase, shorten with "...", or join text from two paragraphs.
- Pick the passages that let the learner check the statement themselves. When the statement is wrong or partly wrong, include the passage that states what the article actually says.
- For not_addressed, give the closest passage, if there is one.

The statement may have been dictated through speech-to-text. Ignore filler words, homophones, and transcription slips when they do not change the meaning.`

const SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['correct', 'partially_correct', 'incorrect', 'not_addressed'] },
    passages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          paragraphId: { type: 'string' },
          quote: { type: 'string' },
        },
        required: ['paragraphId', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['verdict', 'passages'],
  additionalProperties: false,
}

export interface Source {
  title: string
  revision: number | null
  paragraphs: Paragraph[]
}

export interface JudgeResult {
  verdict: Verdict
  passages: JudgedPassage[]
  sources: Array<{ title: string; revision: number | null }>
  model: string
}

// statement: what the learner wrote. context: one line saying what it is about.
export async function judge(statement: string, context: string, articleTitles: string[]): Promise<JudgeResult> {
  const sources = await loadSources(articleTitles)
  if (sources.length === 0) throw new Error('No source article to check against')

  const prompt = `${context}

<statement>
${statement}
</statement>

${sources.map(renderSource).join('\n\n')}`

  // A verdict other than not_addressed needs at least one passage that matches the article.
  // One retry, telling the model which quotes did not match.
  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await askAgent<RawJudgment>(SYSTEM_PROMPT, SCHEMA, prompt + feedback)
    const { valid, invalid } = checkPassages(raw.passages, sources)
    if (valid.length > 0 || raw.verdict === 'not_addressed') {
      return {
        verdict: raw.verdict,
        passages: valid,
        sources: sources.map(({ title, revision }) => ({ title, revision })),
        model: JUDGE_MODEL,
      }
    }
    feedback = `\n\nYour previous answer's passages were not found verbatim in the articles:\n${invalid
      .map((p) => `- [${p.paragraphId}] ${p.quote}`)
      .join('\n')}\nCopy the text exactly from one paragraph.`
  }
  throw new Error('The judge did not return a passage that matches the article text')
}

export async function loadSources(titles: string[]): Promise<Source[]> {
  const out: Source[] = []
  const seen = new Set<string>()
  for (const t of titles) {
    const article = await getArticle(t)
    if (!article || seen.has(article.title)) continue
    seen.add(article.title)
    let total = 0
    const paragraphs = articleParagraphs(article.html).filter((p) => (total += p.text.length) <= MAX_ARTICLE_CHARS)
    out.push({ title: article.title, revision: article.revision, paragraphs })
  }
  return out
}

export function renderSource(s: Source): string {
  let section = ''
  const lines: string[] = []
  for (const p of s.paragraphs) {
    if (p.section !== section) {
      section = p.section
      lines.push(`\n## ${section}`)
    }
    lines.push(`[${p.id}] ${p.text}`)
  }
  return `<article title="${s.title}">${lines.join('\n')}\n</article>`
}

interface RawJudgment {
  verdict: Verdict
  passages: Array<{ paragraphId: string; quote: string }>
}

export interface AgentUsage {
  durationMs: number
  costUsd: number
  inputTokens: number
  outputTokens: number
}

// One structured-output call through the Agent SDK, with no tools, returning exact usage/cost metrics.
export async function askAgentWithUsage<T>(
  systemPrompt: string,
  schema: object,
  prompt: string,
  model: string = JUDGE_MODEL,
): Promise<{ output: T; usage: AgentUsage }> {
  // env replaces the subprocess environment. Dropping ANTHROPIC_API_KEY keeps the
  // call on the Claude Code subscription login instead of API-key billing.
  const { ANTHROPIC_API_KEY: _key, ...env } = process.env
  const run = query({
    prompt,
    options: {
      model,
      systemPrompt,
      tools: [],
      settingSources: [],
      persistSession: false,
      maxTurns: 3,
      outputFormat: { type: 'json_schema', schema: schema as Record<string, unknown> },
      env: { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: 'learning-graph/0.1' },
    },
  })
  // The span records the model, turn count, token counts and cost. It does not record the prompt or the output.
  return logfire.span('askAgent {gen_ai.request.model}', {
    attributes: { 'gen_ai.request.model': model, 'gen_ai.system': 'anthropic' },
    callback: async (span) => {
      for await (const message of run) {
        if (message.type !== 'result') continue
        span.setAttributes({
          'agent.result': message.subtype,
          'agent.num_turns': message.num_turns,
          'agent.duration_ms': message.duration_ms,
          'agent.total_cost_usd': message.total_cost_usd,
          'gen_ai.usage.input_tokens': message.usage.input_tokens,
          'gen_ai.usage.output_tokens': message.usage.output_tokens,
        })
        if (message.subtype !== 'success') throw new Error(`Agent call failed: ${message.subtype}`)
        const out = message.structured_output as T | undefined
        if (!out) throw new Error('Agent returned no structured output')
        return {
          output: out,
          usage: {
            durationMs: message.duration_ms ?? 0,
            costUsd: message.total_cost_usd ?? 0,
            inputTokens: message.usage?.input_tokens ?? 0,
            outputTokens: message.usage?.output_tokens ?? 0,
          },
        }
      }
      throw new Error('Agent call ended without a result')
    },
  })
}

// One structured-output call through the Agent SDK, with no tools.
export async function askAgent<T>(
  systemPrompt: string,
  schema: object,
  prompt: string,
  model: string = JUDGE_MODEL,
): Promise<T> {
  return (await askAgentWithUsage<T>(systemPrompt, schema, prompt, model)).output
}

// Where a quote appears: in the named paragraph, or failing that in any paragraph
// of the sources. Matched with whitespace collapsed.
export function locatePassage(paragraphId: string, rawQuote: string, sources: Source[]): JudgedPassage | null {
  const quote = normalize(rawQuote)
  if (!quote) return null
  let hit: { source: Source; paragraph: Paragraph } | undefined
  for (const source of sources) {
    const named = source.paragraphs.find((x) => x.id === paragraphId)
    if (named?.text.includes(quote)) hit = { source, paragraph: named }
  }
  if (!hit) {
    for (const source of sources) {
      const any = source.paragraphs.find((x) => x.text.includes(quote))
      if (any) hit = { source, paragraph: any }
    }
  }
  return hit
    ? { articleTitle: hit.source.title, sectionTitle: hit.paragraph.section, paragraphId: hit.paragraph.id, quote }
    : null
}

// Keep passages that locatePassage finds in the sources.
function checkPassages(passages: RawJudgment['passages'], sources: Source[]) {
  const valid: JudgedPassage[] = []
  const invalid: RawJudgment['passages'] = []
  for (const p of passages) {
    const hit = locatePassage(p.paragraphId, p.quote, sources)
    if (hit) valid.push(hit)
    else invalid.push(p)
  }
  return { valid, invalid }
}
