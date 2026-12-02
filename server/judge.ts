import { query } from '@anthropic-ai/claude-agent-sdk'
import type { JsonSchemaOutputFormat, McpSdkServerConfigWithInstance, SDKAssistantMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Span } from '@opentelemetry/api'
import { span as logfireSpan, warning } from '@pydantic/logfire-node'
import type { SourcePassage, Verdict } from '../shared/types.ts'
import { agentLimiter, createAbortError, isAbortError } from './agentLimiter.ts'
import type { AgentPriority } from './agentLimiter.ts'
import { articleParagraphs, normalize } from './articleText.ts'
import type { Paragraph } from './articleText.ts'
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
  paragraphs: Array<Paragraph>
}

export interface JudgeResult {
  verdict: Verdict
  sourcePassages: Array<SourcePassage>
  sources: Array<{ title: string; revision: number | null }>
  model: string
}

// statement: what the learner wrote. context: one line saying what it is about.
export async function judge(statement: string, context: string, articleTitles: Array<string>): Promise<JudgeResult> {
  const sources = await loadSources(articleTitles)
  if (sources.length === 0) { throw new Error('No source article to check against') }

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
        sourcePassages: valid,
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

export async function loadSources(titles: Array<string>): Promise<Array<Source>> {
  const out: Array<Source> = []
  const seen = new Set<string>()
  for (const t of titles) {
    const article = await getArticle(t)
    if (!article || seen.has(article.title)) { continue }
    seen.add(article.title)
    let total = 0
    const paragraphs = articleParagraphs(article.html).filter((p) => (total += p.text.length) <= MAX_ARTICLE_CHARS)
    out.push({ title: article.title, revision: article.revision, paragraphs })
  }
  return out
}

export function renderSource(s: Source): string {
  let section = ''
  const lines: Array<string> = []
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

// A structured-output call whose first StructuredOutput call validates takes 2 turns:
// the tool call, then the closing turn. More turns mean the SDK rejected an output and asked again.
const CLEAN_TURNS = 2
// Attribute values are capped so one gap check with long notes cannot produce a huge span.
const MAX_LOGGED_CHARS = 20_000

type TranscriptEntry =
  | { role: 'assistant'; kind: 'text'; text: string }
  | { role: 'assistant'; kind: 'tool_use'; name: string; input: unknown }
  | { role: 'user'; kind: 'tool_result'; isError: boolean; content: unknown }
  | { role: 'user'; kind: 'text'; text: string }

function clip(text: string): string {
  return text.length > MAX_LOGGED_CHARS ? `${text.slice(0, MAX_LOGGED_CHARS)}… [${text.length - MAX_LOGGED_CHARS} chars cut]` : text
}

// Flattens one top-level SDK message into transcript entries. Thinking blocks are left out.
function transcriptEntries(message: SDKAssistantMessage | SDKUserMessage): Array<TranscriptEntry> {
  if (message.type === 'assistant') {
    return message.message.content.flatMap((block): Array<TranscriptEntry> => {
      if (block.type === 'text') { return [{ role: 'assistant', kind: 'text', text: block.text }] }
      if (block.type === 'tool_use') { return [{ role: 'assistant', kind: 'tool_use', name: block.name, input: block.input }] }
      return []
    })
  }
  const content = message.message.content
  if (typeof content === 'string') { return [{ role: 'user', kind: 'text', text: content }] }
  return content.flatMap((block): Array<TranscriptEntry> => {
    if (block.type === 'tool_result') {
      return [{ role: 'user', kind: 'tool_result', isError: block.is_error ?? false, content: block.content }]
    }
    if (block.type === 'text') { return [{ role: 'user', kind: 'text', text: block.text }] }
    return []
  })
}

// Writes the prompt and transcript of a retried or failed call onto its askAgent span, and logs a
// warning in the same trace so these calls can be found with `span_name = 'askAgent retried: {agent.result}'`.
function recordRetry(
  span: Span,
  r: { model: string; subtype: string; numTurns: number; systemPrompt: string; prompt: string; transcript: Array<TranscriptEntry> },
): void {
  const transcriptJson = clip(JSON.stringify(r.transcript))
  span.setAttributes({
    'agent.prompt': clip(r.prompt),
    'agent.system_prompt_head': r.systemPrompt.slice(0, 200),
    'agent.transcript': transcriptJson,
  })
  warning('askAgent retried: {agent.result}', {
    'agent.result': r.subtype,
    'agent.num_turns': r.numTurns,
    'gen_ai.request.model': r.model,
    'agent.system_prompt_head': r.systemPrompt.slice(0, 200),
    'agent.prompt': clip(r.prompt),
    'agent.transcript': transcriptJson,
  })
}

// JSON Schema for an agent call's structured output, as the Agent SDK takes it.
export type OutputSchema = JsonSchemaOutputFormat['schema']

export interface AgentUsage {
  durationMs: number
  costUsd: number
  inputTokens: number
  outputTokens: number
}

export type { AgentPriority } from './agentLimiter.ts'

export interface AgentCallOptions {
  priority?: AgentPriority
  signal?: AbortSignal
  timeoutMs?: number
  onQueued?: (promote: () => void) => void
}

export interface AgentExtraOptions extends AgentCallOptions {
  mcpServers?: Record<string, McpSdkServerConfigWithInstance>
  allowedTools?: Array<string>
  maxTurns?: number
  spawnClaudeCodeProcess?: NonNullable<Parameters<typeof query>[0]['options']>['spawnClaudeCodeProcess']
}

// One structured-output call through the Agent SDK, optionally with in-process MCP tools, returning exact usage/cost metrics.
export async function askAgentWithUsage<T>(
  systemPrompt: string,
  schema: OutputSchema,
  prompt: string,
  model: string = JUDGE_MODEL,
  extraOptions?: AgentExtraOptions,
): Promise<{ output: T; usage: AgentUsage }> {
  const task = agentLimiter.schedule(
    async (runSignal, meta) => {
      if (runSignal.aborted) { throw createAbortError(runSignal.reason) }

      const abortController = new AbortController()
      const onRunAbort = () => {
        if (!abortController.signal.aborted) { abortController.abort(runSignal.reason) }
      }
      runSignal.addEventListener('abort', onRunAbort, { once: true })

      try {
        // env replaces the subprocess environment. Dropping ANTHROPIC_API_KEY keeps the
        // call on the Claude Code subscription login instead of API-key billing.
        const { ANTHROPIC_API_KEY: _key, ...env } = process.env
        const options: Parameters<typeof query>[0]['options'] = {
          model,
          systemPrompt,
          tools: [],
          settingSources: [],
          persistSession: false,
          // A structured-output call takes 2 turns when the first StructuredOutput call validates.
          // Sonnet sometimes needs a retry (4 turns), which failed at maxTurns 3.
          maxTurns: extraOptions?.maxTurns ?? 6,
          outputFormat: { type: 'json_schema', schema },
          abortController,
          env: { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: 'learning-graph/0.1' },
        }
        if (extraOptions?.mcpServers) { options.mcpServers = extraOptions.mcpServers }
        if (extraOptions?.allowedTools) { options.allowedTools = extraOptions.allowedTools }
        if (extraOptions?.spawnClaudeCodeProcess) { options.spawnClaudeCodeProcess = extraOptions.spawnClaudeCodeProcess }
        const run = query({ prompt, options })
        // The span records the model, turn count, token counts and cost. When a call needs more than
        // CLEAN_TURNS turns or fails, it also records the prompt and the transcript (see recordRetry).
        return await logfireSpan('askAgent {gen_ai.request.model}', {
          attributes: {
            'gen_ai.request.model': model,
            'gen_ai.system': 'anthropic',
            'agent.priority': meta.priority,
            'agent.queue_wait_ms': meta.queueWaitMs,
          },
          callback: async (span) => {
            const transcript: Array<TranscriptEntry> = []
            try {
              for await (const message of run) {
                if (message.type === 'assistant' || message.type === 'user') {
                  if (message.parent_tool_use_id === null) { transcript.push(...transcriptEntries(message)) }
                  continue
                }
                if (message.type !== 'result') { continue }
                span.setAttributes({
                  'agent.result': message.subtype,
                  'agent.num_turns': message.num_turns,
                  'agent.duration_ms': message.duration_ms,
                  'agent.total_cost_usd': message.total_cost_usd,
                  'gen_ai.usage.input_tokens': message.usage.input_tokens,
                  'gen_ai.usage.output_tokens': message.usage.output_tokens,
                })
                if (message.subtype !== 'success' || message.num_turns > CLEAN_TURNS) {
                  recordRetry(span, { model, subtype: message.subtype, numTurns: message.num_turns, systemPrompt, prompt, transcript })
                }
                if (message.subtype !== 'success') { throw new Error(`Agent call failed: ${message.subtype}`) }
                // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the SDK validated structured_output against `schema`; callers pick T to match that schema
                const out = message.structured_output as T | undefined
                if (!out) { throw new Error('Agent returned no structured output') }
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
              if (runSignal.aborted) {
                span.setAttribute('agent.aborted', true)
                throw createAbortError(runSignal.reason)
              }
              throw new Error('Agent call ended without a result')
            } catch (error) {
              if (isAbortError(error) || runSignal.aborted) {
                span.setAttribute('agent.aborted', true)
                throw isAbortError(error) ? error : createAbortError(runSignal.reason)
              }
              throw error
            }
          },
        })
      } finally {
        runSignal.removeEventListener('abort', onRunAbort)
      }
    },
    { priority: extraOptions?.priority, signal: extraOptions?.signal, timeoutMs: extraOptions?.timeoutMs },
  )

  extraOptions?.onQueued?.(task.promote)
  return task.promise
}

// One structured-output call through the Agent SDK, with no tools.
export async function askAgent<T>(
  systemPrompt: string,
  schema: OutputSchema,
  prompt: string,
  model: string = JUDGE_MODEL,
  callOptions?: AgentCallOptions,
): Promise<T> {
  return (await askAgentWithUsage<T>(systemPrompt, schema, prompt, model, callOptions)).output
}

// Where a quote appears: in the named paragraph, or failing that in any paragraph
// of the sources. Matched with whitespace collapsed.
export function locatePassage(paragraphId: string, rawQuote: string, sources: Array<Source>): SourcePassage | null {
  const quote = normalize(rawQuote)
  if (!quote) { return null }
  let hit: { source: Source; paragraph: Paragraph } | undefined
  for (const source of sources) {
    const named = source.paragraphs.find((x) => x.id === paragraphId)
    if (named?.text.includes(quote)) { hit = { source, paragraph: named } }
  }
  if (!hit) {
    for (const source of sources) {
      const any = source.paragraphs.find((x) => x.text.includes(quote))
      if (any) { hit = { source, paragraph: any } }
    }
  }
  return hit
    ? { articleTitle: hit.source.title, sectionTitle: hit.paragraph.section, paragraphId: hit.paragraph.id, quote }
    : null
}

// Keep passages that locatePassage finds in the sources.
function checkPassages(passages: RawJudgment['passages'], sources: Array<Source>) {
  const valid: Array<SourcePassage> = []
  const invalid: RawJudgment['passages'] = []
  for (const p of passages) {
    const hit = locatePassage(p.paragraphId, p.quote, sources)
    if (hit) { valid.push(hit) }
    else { invalid.push(p) }
  }
  return { valid, invalid }
}
