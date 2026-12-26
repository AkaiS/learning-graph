import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { toSafeWebUrl } from '../shared/webUrl.ts'
import type { AgentExtraOptions, askAgent } from './judge.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-synthesis-'))
process.env.LG_DB_PATH = path.join(dir, 'test.db')
const { db } = await import('./db.ts')
const { articles, edges, nodes, sources, webSources } = await import('./schema.ts')
const { bindSource, saveWikipediaSource } = await import('./conceptSources.ts')
const { runJudge } = await import('./entries.ts')
const { judgePrompt, loadSources } = await import('./judge.ts')
const { INLINE_BUDGET_CHARS, SOURCE_TOOL_NAMES } = await import('./sourceIndex.ts')
const { promptChars } = await import('./articleText.ts')
const { judgeSynthesis, SYNTHESIS_PROMPT, synthesisContext, synthesisVerdict } = await import('./synthesisJudge.ts')
const { synthesisSources } = await import('./synthesisSources.ts')

// Wikipedia answers "no such page" to anything that is not in the articles table.
globalThis.fetch = async () => new Response('{}', { status: 404 })
process.on('exit', () => {
  db.$client.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const at = '2026-01-01T00:00:00.000Z'
const paragraphs = (texts: Array<string>, prefix = 'mw') => `<section><h2>Body</h2>${texts.map((t, i) => `<p id="${prefix}${i + 1}">${t}</p>`).join('')}</section>`
const filler = (topic: string, chars: number) =>
  Array.from({ length: Math.ceil(chars / 500) }, (_, i) => `Paragraph ${i} about ${topic} repeats routine background. `.repeat(12).slice(0, 499))

function wikipedia(title: string, texts: Array<string>) {
  db.insert(articles).values({ title, html: paragraphs(texts), canonicalUrl: `https://en.wikipedia.org/wiki/${title}`, fetchedAt: at, revision: 7 }).run()
  return saveWikipediaSource(title).source.id
}

function webSource(id: string, texts: Array<string>) {
  db.insert(webSources)
    .values({
      id,
      urlKey: `key-${id}`,
      url: toSafeWebUrl(`https://example.com/${id}`),
      title: `Page ${id}`,
      html: paragraphs(texts, 'lgp-'),
      contentHash: `hash-${id}`,
      captureMethod: 'server_fetch',
      capturedAt: at,
    })
    .run()
  db.insert(sources).values({ id: `source-${id}`, kind: 'web', webSourceId: id, title: `Page ${id}`, addedAt: at }).run()
  return `source-${id}`
}

let made = 0
function edgeBetween(a: Array<string>, b: Array<string>, { evidenceArticle = null, description = 'Heat follows from current because of resistance.' }: { evidenceArticle?: string | null; description?: string } = {}) {
  const n = ++made
  const concept = (id: string, term: string, bound: Array<string>) => {
    db.insert(nodes).values({ id, term, x: 0, y: 0, createdAt: at, autoResolveWikipedia: false }).run()
    for (const sourceId of bound) { bindSource(id, sourceId) }
    return db.select().from(nodes).where(eq(nodes.id, id)).get()!
  }
  const source = concept(`a${n}`, 'Current', a)
  const target = concept(`b${n}`, 'Heat', b)
  const edge = db
    .insert(edges)
    .values({ id: `e${n}`, sourceId: source.id, targetId: target.id, description, evidenceArticle, createdAt: at })
    .returning()
    .get()
  return { edge, source, target }
}

interface AskCall { system: string; prompt: string; extra?: AgentExtraOptions }
function fakeAsk(replies: Array<unknown>) {
  const calls: Array<AskCall> = []
  async function ask<S extends z.ZodType>(system: string, schema: S, prompt: string, _model?: string, extra?: AgentExtraOptions): Promise<z.infer<S>> {
    calls.push({ system, prompt, extra })
    return schema.parse(replies.shift())
  }
  return { ask: ask satisfies typeof askAgent, calls }
}

const passage = (paragraphId: string, quote: string, stance: 'supports' | 'contradicts' | 'related' = 'supports') => ({ paragraphId, quote, stance })
const fact = (claim: string, ...passages: Array<ReturnType<typeof passage>>) => ({ claim, passages })
const link = (status: string, ...passages: Array<ReturnType<typeof passage>>) => ({ status, step: status === 'follows' ? null : 'A step is missing.', passages })
const titlesOf = (found: Array<{ title: string }>) => found.map((s) => s.title)

const current = wikipedia('Current', ['Current is a flow of charge.', ...filler('current', 70_000)])
const heat = wikipedia('Heat', ['Current through a resistance produces heat.'])
const history = wikipedia('History', ['Joule measured the heat of a wire.'])

await test('an edge with only Wikipedia articles builds the prompt it built before Bound Sources were read', async () => {
  for (const evidenceArticle of [null, 'History', 'Heat']) {
    const { edge, source, target } = edgeBetween([current], [heat], { evidenceArticle })
    const evidence = await synthesisSources(edge, source, target)
    const { ask, calls } = fakeAsk([{ facts: [fact('Current is a flow of charge.')], link: link('needs_step') }])
    await judgeSynthesis(edge.description!, synthesisContext(source, target), evidence, ask)

    const before = await loadSources(['Current', 'Heat', evidenceArticle].filter((t) => t !== null), [edge.description!, 'Current Heat'])
    const context = 'The statement describes how "Current" relates to "Heat" (an arrow from Current to Heat).'
    assert.deepEqual(calls.map((c) => [c.system, c.prompt, c.extra]), [[SYNTHESIS_PROMPT, judgePrompt(edge.description!, context, before), undefined]])
  }
})

await test('every Bound Source of both Concept Nodes is read once, after the primary and evidence articles', async () => {
  const page = webSource('shared', ['A wire warms up while it carries a current.'])
  const other = webSource('other', ['A lamp glows because its filament is hot.'])
  const { edge, source, target } = edgeBetween([current, page], [heat, page, other, history], { evidenceArticle: 'History' })
  const evidence = await synthesisSources(edge, source, target)
  assert.deepEqual(titlesOf(evidence.sources), ['Current', 'Heat', 'History', 'Page shared', 'Page other'])
  assert.deepEqual(evidence.unchecked, [])
  assert.deepEqual(evidence.windowedDocs, [])
})

await test('many long Bound Sources share one inline budget, and a short one still goes whole', async () => {
  const long = Array.from({ length: 6 }, (_, i) => webSource(`long${i}`, [...filler(`topic ${i}`, 80_000), `Resistance turns current into heat, says page ${i}.`]))
  const short = webSource('short', ['Resistance is opposition to current.'])
  const { edge, source, target } = edgeBetween([current, ...long], [heat, short])
  const { sources: read, windowedDocs } = await synthesisSources(edge, source, target)
  const others = read.filter((s) => s.webSourceId)
  assert.equal(others.length, 7)
  assert.equal(windowedDocs.length, 6)
  assert.ok(others.flatMap((s) => s.paragraphs).reduce((sum, p) => sum + promptChars(p), 0) <= INLINE_BUDGET_CHARS)
  assert.deepEqual(others.map((s) => s.window), [...Array.from({ length: 6 }, () => 'section'), 'whole'])
  for (const s of others.slice(0, 6)) { assert.match(s.paragraphs.map((p) => p.text).join(' '), /Resistance turns current into heat/) }
})

await test('a Source that cannot be read is named in the saved Judgment', async () => {
  const gone = saveWikipediaSource('Deleted article').source.id
  const empty = webSource('empty', [])
  const { edge, source, target } = edgeBetween([current, gone], [heat, empty], { evidenceArticle: 'No such page' })
  const evidence = await synthesisSources(edge, source, target)
  assert.deepEqual(titlesOf(evidence.sources), ['Current', 'Heat'])
  assert.deepEqual(titlesOf(evidence.unchecked), ['No such page', 'Deleted article', 'Page empty'])
  assert.ok(evidence.unchecked.every((s) => s.unchecked))

  const { ask } = fakeAsk([{ facts: [fact('Current is a flow of charge.', passage('mw1', 'Current is a flow of charge.'))], link: link('follows') }])
  const judgment = await runJudge('edge', edge.id, edge.description!, 'ctx', evidence.sources, (s, c) => judgeSynthesis(s, c, evidence, ask))
  assert.deepEqual(judgment?.uncheckedSources, ['No such page', 'Deleted article', 'Page empty'])
  assert.equal(judgment?.verdict, 'correct')
})

await test('a passage from a bound Web Source supports a fact, and names that Web Source', async () => {
  const page = webSource('cited', ['A thin wire gets hotter than a thick wire.'])
  const decoy = webSource('decoy', ['Paragraph one of another page.'])
  const { edge, source, target } = edgeBetween([current, decoy], [heat, page])
  const evidence = await synthesisSources(edge, source, target)
  const { ask } = fakeAsk([{ facts: [fact('A thin wire gets hotter.', passage('lgp-1', 'A thin wire gets hotter than a thick wire.'))], link: link('follows') }])
  const result = await judgeSynthesis(edge.description!, 'ctx', evidence, ask)
  assert.deepEqual(result.sourcePassages, [
    { articleTitle: 'Page cited', sectionTitle: 'Body', paragraphId: 'lgp-1', quote: 'A thin wire gets hotter than a thick wire.', webSourceId: 'cited' },
  ])
})

await test('a fact without a passage is looked up with tools, only over the Bound Sources that were cut', async () => {
  const rare = 'The melting filament glows because its resistance is high.'
  const book = webSource('book', [...filler('units', 90_000), rare])
  const small = webSource('small', ['Resistance is opposition to current, briefly.'])
  const { edge, source, target } = edgeBetween([current, book], [heat, small])
  const evidence = await synthesisSources(edge, source, target)
  const missing = { facts: [fact('A filament glows.')], link: link('needs_step') }
  const found = { facts: [fact('A filament glows.', passage('lgp-181', rare))], link: link('follows') }

  const { ask, calls } = fakeAsk([missing, found])
  const result = await judgeSynthesis(edge.description!, 'ctx', evidence, ask)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].extra?.allowedTools, SOURCE_TOOL_NAMES)
  assert.match(calls[1].system, /- d1: Page book\nThree/)
  assert.equal(result.verdict, 'correct')
  assert.equal(result.sourcePassages[0].webSourceId, 'book')
  assert.deepEqual(result.sources.map((s) => [s.title, s.window]), [['Current', 'section'], ['Heat', undefined], ['Page book', 'tools'], ['Page small', 'whole']])

  const denied = { ...missing, link: link('contradicted') }
  for (const [reply, verdict] of [[found, 'correct'], [denied, 'incorrect']] as const) {
    const settled = fakeAsk([reply])
    assert.equal((await judgeSynthesis(edge.description!, 'ctx', evidence, settled.ask)).verdict, verdict)
    assert.equal(settled.calls.length, 1)
  }
})

await test('a quote that is not in the Sources is asked for once more, and then counts as no support', async () => {
  const { edge, source, target } = edgeBetween([current], [heat])
  const evidence = await synthesisSources(edge, source, target)
  const real = fact('Current is a flow of charge.', passage('mw1', 'Current is a flow of charge.'))
  const invented = fact('Heat is energy.', passage('mw1', 'Heat is a form of energy, everyone knows.'))

  const { ask, calls } = fakeAsk([{ facts: [real, invented], link: link('follows') }, { facts: [real, invented], link: link('follows') }])
  const result = await judgeSynthesis(edge.description!, 'ctx', evidence, ask)
  assert.match(calls[1].prompt, /not found verbatim[\s\S]*everyone knows/)
  assert.deepEqual(result.facts.map((f) => f.status), ['supported', 'missing'])
  assert.equal(result.verdict, 'partially_correct')

  const never = fakeAsk([{ facts: [invented], link: link('follows') }, { facts: [invented], link: link('follows') }])
  await assert.rejects(judgeSynthesis(edge.description!, 'ctx', evidence, never.ask), /did not return a passage/)
})

await test('when Sources disagree the fact is disputed and both passages are returned, the contradicting one first', async () => {
  const page = webSource('disagrees', ['Current is a flow of heat.'])
  const { edge, source, target } = edgeBetween([current, page], [heat])
  const evidence = await synthesisSources(edge, source, target)
  const both = fact('Current is a flow of charge.', passage('mw1', 'Current is a flow of charge.'), passage('lgp-1', 'Current is a flow of heat.', 'contradicts'))
  const { ask } = fakeAsk([{ facts: [both], link: link('follows') }])
  const result = await judgeSynthesis(edge.description!, 'ctx', evidence, ask)
  assert.equal(result.facts[0].status, 'disputed')
  assert.equal(result.verdict, 'partially_correct')
  assert.deepEqual(result.sourcePassages.map((p) => p.articleTitle), ['Page disagrees', 'Current'])
})

await test('the verdict follows from the facts and the link', () => {
  const facts = (...statuses: Array<Parameters<typeof synthesisVerdict>[0][number]['status']>) => statuses.map((status) => ({ status }))
  assert.equal(synthesisVerdict(facts('supported', 'supported'), { status: 'follows' }), 'correct')
  assert.equal(synthesisVerdict(facts('supported', 'missing'), { status: 'follows' }), 'partially_correct')
  assert.equal(synthesisVerdict(facts('supported'), { status: 'needs_step' }), 'partially_correct')
  assert.equal(synthesisVerdict(facts('supported'), { status: 'overstated' }), 'partially_correct')
  assert.equal(synthesisVerdict(facts('supported'), { status: 'contradicted' }), 'incorrect')
  assert.equal(synthesisVerdict(facts('supported', 'contradicted'), { status: 'needs_step' }), 'incorrect')
  assert.equal(synthesisVerdict(facts('missing', 'missing'), { status: 'needs_step' }), 'not_addressed')
})
