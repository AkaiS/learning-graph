import { query } from '@anthropic-ai/claude-agent-sdk'
import type { JsonSchemaOutputFormat, McpSdkServerConfigWithInstance, SDKAssistantMessage, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Span } from '@opentelemetry/api'
import { z } from 'zod'
import { span as logfireSpan, warning } from '@pydantic/logfire-node'
import { Verdict } from '../shared/types.ts'
import type { SourcePassage } from '../shared/types.ts'
import { agentLimiter, createAbortError, isAbortError } from './agentLimiter.ts'
import type { AgentPriority } from './agentLimiter.ts'
import { articleParagraphs, captionLine, normalize, promptChars, promptText, verbatimQuote } from './articleText.ts'
import type { Paragraph, VerbatimQuote } from './articleText.ts'
import type { JudgedSource } from './schema.ts'
import { ensureWikipediaIndexed, sourceWindow } from './sourceIndex.ts'
import { getArticle } from './wikipedia.ts'

export const JUDGE_MODEL = 'claude-opus-5-5'
export const FAST_MODEL = 'sonnet'

const MAX_ARTICLE_CHARS = 60_000

export const SYSTEM_PROMPT = `You check a learner's statement against source articles.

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

export const JUDGE_SCHEMA = z.object({
  verdict: Verdict,
  passages: z.array(z.object({ paragraphId: z.string(), quote: z.string() })),
})

export interface Source {
  title: string
  revision: number | null
  paragraphs: Array<Paragraph>
  webSourceId?: string
  contentHash?: string
  parseHash?: string
  /** How much of an indexed document the judge saw: all of it, a section window, or what its tools read. */
  window?: JudgedSource['window']
}

export interface JudgeResult {
  verdict: Verdict
  sourcePassages: Array<SourcePassage>
  sources: Array<JudgedSource>
  model: string
}

export function judgePrompt(statement: string, context: string, sources: Array<Source>): string {
  return `${context}

<statement>
${statement}
</statement>

${sources.map(renderSource).join('\n\n')}`
}

export async function judgeAgainst(
  statement: string,
  context: string,
  sources: Array<Source>,
  ask: typeof askAgent = askAgent,
): Promise<JudgeResult> {
  if (sources.length === 0) { throw new Error('No source article to check against') }

  const prompt = judgePrompt(statement, context, sources)

  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await ask(SYSTEM_PROMPT, JUDGE_SCHEMA, prompt + feedback)
    const { valid, invalid } = checkPassages(raw.passages, sources)
    if (valid.length > 0 || raw.verdict === 'not_addressed') {
      return {
        verdict: raw.verdict,
        sourcePassages: valid,
        sources: sources.map(judgedSource),
        model: JUDGE_MODEL,
      }
    }
    feedback = `\n\nYour previous answer's passages were not found verbatim in the articles:\n${invalid
      .map((p) => `- [${p.paragraphId}] ${p.quote}`)
      .join('\n')}\nCopy the text exactly from one paragraph.`
  }
  throw new Error('The judge did not return a passage that matches the article text')
}

export function judgedSource({ title, revision, webSourceId, contentHash, parseHash, window }: Source): JudgedSource {
  const out: JudgedSource = webSourceId ? { title, revision, webSourceId, contentHash } : { title, revision }
  if (parseHash) { out.parseHash = parseHash }
  if (window) { out.window = window }
  return out
}

/**
 * Judge Sources for Wikipedia articles. An article at or under MAX_ARTICLE_CHARS goes whole. A
 * longer one goes as the sourceWindow that `queries` pick from its block index, or as its head
 * when there are no queries (ensureSourceClaims reads the head).
 */
export async function loadSources(titles: Array<string>, queries: Array<string> = []): Promise<Array<Source>> {
  const out: Array<Source> = []
  const seen = new Set<string>()
  for (const t of titles) {
    const article = await getArticle(t)
    if (!article || seen.has(article.title)) { continue }
    seen.add(article.title)
    const paragraphs = articleParagraphs(article.html)
    const head = headOf(paragraphs)
    const window = head.length < paragraphs.length && queries.length > 0 ? queryWindow(await ensureWikipediaIndexed(article.title), queries) : null
    out.push(window ?? { title: article.title, revision: article.revision, paragraphs: head })
  }
  return out
}

/** The leading paragraphs that fit MAX_ARTICLE_CHARS: all of them for a short source. */
export function headOf(paragraphs: Array<Paragraph>): Array<Paragraph> {
  let total = 0
  return paragraphs.filter((p) => (total += promptChars(p)) <= MAX_ARTICLE_CHARS)
}

/** The sourceWindow of an indexed document for `queries`, or null when there is no document. */
export function queryWindow(docId: string | null, queries: Array<string>): Source | null {
  const window = docId ? sourceWindow(docId, queries) : null
  return window && { ...window, window: 'section' }
}

export function renderSource(s: Source): string {
  let section = ''
  const lines: Array<string> = []
  for (const p of s.paragraphs) {
    if (p.section !== section) {
      section = p.section
      lines.push(`\n## ${section}`)
    }
    lines.push(`${captionLine(p)}[${p.id}] ${promptText(p)}`)
  }
  return `<article title="${s.title}">${lines.join('\n')}\n</article>`
}

type RawJudgment = z.infer<typeof JUDGE_SCHEMA>

// A structured-output call whose first StructuredOutput call validates takes 2 turns:
// the tool call, then the closing turn. More turns mean the SDK rejected an output and asked again.
const CLEAN_TURNS = 2
const MAX_LOGGED_CHARS = 20_000

type TranscriptEntry =
  | { role: 'assistant'; kind: 'text'; text: string }
  | { role: 'assistant'; kind: 'tool_use'; name: string; input: unknown }
  | { role: 'user'; kind: 'tool_result'; isError: boolean; content: unknown }
  | { role: 'user'; kind: 'text'; text: string }

function clip(text: string): string {
  return text.length > MAX_LOGGED_CHARS ? `${text.slice(0, MAX_LOGGED_CHARS)}… [${text.length - MAX_LOGGED_CHARS} chars cut]` : text
}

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

function outputFormatSchema(schema: z.ZodType): JsonSchemaOutputFormat['schema'] {
  const { $schema: _, ...json } = z.toJSONSchema(schema, {
    override: ({ jsonSchema }) => {
      if (jsonSchema.type === 'integer') {
        delete jsonSchema.minimum
        delete jsonSchema.maximum
      }
    },
  })
  return json
}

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
  /** Span attributes read when the call ends, such as `agent.tool_calls` from a tool server. */
  telemetry?: () => Record<string, number>
  /** Called with each message of the run as it arrives, so an eval can time and count tool calls. */
  onMessage?: (message: SDKMessage) => void
}

export async function askAgentWithUsage<S extends z.ZodType>(
  systemPrompt: string,
  schema: S,
  prompt: string,
  model: string = JUDGE_MODEL,
  extraOptions?: AgentExtraOptions,
): Promise<{ output: z.infer<S>; usage: AgentUsage }> {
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
          // Without this, the subscription login adds the account's claude.ai connectors (Notion and so on)
          // to every call: about 168k tokens of tools the prompts never use, some of which can write.
          strictMcpConfig: true,
          persistSession: false,
          // A structured-output call takes 2 turns when the first StructuredOutput call validates.
          // Sonnet sometimes needs a retry (4 turns), which failed at maxTurns 3.
          maxTurns: extraOptions?.maxTurns ?? 6,
          outputFormat: { type: 'json_schema', schema: outputFormatSchema(schema) },
          abortController,
          env: { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: 'learning-graph/0.1' },
        }
        if (extraOptions?.mcpServers) { options.mcpServers = extraOptions.mcpServers }
        if (extraOptions?.allowedTools) { options.allowedTools = extraOptions.allowedTools }
        if (extraOptions?.spawnClaudeCodeProcess) { options.spawnClaudeCodeProcess = extraOptions.spawnClaudeCodeProcess }
        const run = query({ prompt, options })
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
                extraOptions?.onMessage?.(message)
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
                if (extraOptions?.telemetry) { span.setAttributes(extraOptions.telemetry()) }
                // A call with tools takes a turn per tool call, so only a failure counts as a retry.
                const retried = extraOptions?.mcpServers ? message.subtype !== 'success' : message.subtype !== 'success' || message.num_turns > CLEAN_TURNS
                if (retried) {
                  recordRetry(span, { model, subtype: message.subtype, numTurns: message.num_turns, systemPrompt, prompt, transcript })
                }
                if (message.subtype !== 'success') { throw new Error(`Agent call failed: ${message.subtype}`) }
                if (message.structured_output === undefined) { throw new Error('Agent returned no structured output') }
                return {
                  output: schema.parse(message.structured_output),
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

export async function askAgent<S extends z.ZodType>(
  systemPrompt: string,
  schema: S,
  prompt: string,
  model: string = JUDGE_MODEL,
  extraOptions?: AgentExtraOptions,
): Promise<z.infer<S>> {
  return (await askAgentWithUsage(systemPrompt, schema, prompt, model, extraOptions)).output
}

export function locatePassage(paragraphId: string, rawQuote: string, sources: Array<Source>): SourcePassage | null {
  const quote = normalize(rawQuote)
  if (!quote) { return null }
  const hit = holder(sources, quote, (p) => p.id === paragraphId) ?? holder(sources, quote, () => true)
  if (!hit) { return null }
  const passage: SourcePassage = { articleTitle: hit.source.title, sectionTitle: hit.paragraph.section, paragraphId: hit.found.id, quote: hit.found.quote }
  if (hit.source.webSourceId) { passage.webSourceId = hit.source.webSourceId }
  return passage
}

function holder(sources: Array<Source>, quote: string, candidate: (p: Paragraph) => boolean) {
  let hit: { source: Source; paragraph: Paragraph; found: VerbatimQuote } | undefined
  for (const source of sources) {
    for (const paragraph of source.paragraphs) {
      const found = candidate(paragraph) ? verbatimQuote(paragraph, quote) : null
      if (found) {
        hit = { source, paragraph, found }
        break
      }
    }
  }
  return hit
}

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
