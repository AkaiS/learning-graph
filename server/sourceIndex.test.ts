import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import { toSafeWebUrl } from '../shared/webUrl.ts'
import type { ParsedBlock, ParsedSection, ParsedSource } from './sourceIndex.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-source-index-'))
process.env.LG_DB_PATH = path.join(dir, 'test.db')
const { db } = await import('./db.ts')
const { articles, notes, sourceBlocks, sourceDocs, sourceSections, webSources } = await import('./schema.ts')
const { articleParagraphs, normalize } = await import('./articleText.ts')
const { loadSources, locatePassage, renderSource } = await import('./judge.ts')
const { captureWebSource, captureWebSourceNote, loadWebSource, WebSourceInputError } = await import('./webSources.ts')
const index = await import('./sourceIndex.ts')
const {
  BUDGET_USED,
  buildSeedPrompt,
  createSourceTools,
  ensureWebSourceIndexed,
  ensureWikipediaIndexed,
  indexSource,
  INLINE_BUDGET_CHARS,
  MAX_BLOCK_CHARS,
  mathTerms,
  openReadOnlyIndex,
  outline,
  readBlocks,
  SEARCH_TEXT_VERSION,
  searchBlocks,
  searchText,
  sectionWindow,
  SOURCE_TOOL_NAMES,
  sourceWindow,
  TOOL_BUDGET_CALLS,
  TOOL_MAX_TURNS,
  TOOL_RESULT_CHARS,
  toMatch,
  validateQuote,
} = index

process.on('exit', () => {
  db.$client.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const at = '2026-01-01T00:00:00.000Z'
const sqlite = db.$client
const ftsRowids = (match: string) =>
  sqlite.prepare<[string], { rowid: number }>('SELECT rowid FROM source_blocks_fts WHERE source_blocks_fts MATCH ? ORDER BY rowid').all(match).map((r) => r.rowid)
const ftsCommand = (command: string) => sqlite.prepare(`INSERT INTO source_blocks_fts(source_blocks_fts) VALUES ('${command}')`).run()
const vocabSize = () => sqlite.prepare<[], { n: number }>('SELECT count(*) AS n FROM source_blocks_vocab').get()?.n
const blocksOf = (docId: string) =>
  db.select().from(sourceBlocks).where(eq(sourceBlocks.docId, docId)).orderBy(sourceBlocks.ordinal).all()
const docOf = (docId: string) => db.select().from(sourceDocs).where(eq(sourceDocs.id, docId)).get()

let refCounter = 0
function source(blocks: Array<ParsedBlock>, sections: Array<ParsedSection>, overrides: Partial<ParsedSource> = {}): ParsedSource {
  return {
    kind: 'pdf',
    refKey: `test:${++refCounter}`,
    webSourceId: null,
    title: 'Physics',
    contentVersion: 'v1',
    pageCount: null,
    sections,
    blocks,
    ...overrides,
  }
}
const block = (id: string, sectionKey: string, text: string, extra: Partial<ParsedBlock> = {}): ParsedBlock => ({
  id,
  sectionKey,
  type: 'paragraph',
  text,
  ...extra,
})
const top = (key: string, title: string, extra: Partial<ParsedSection> = {}): ParsedSection => ({ key, parentKey: null, title, ...extra })

function webSource(id: string, html: string, captureMethod: 'server_fetch' | 'pdf_upload' = 'server_fetch') {
  db.insert(webSources)
    .values({
      id,
      urlKey: `key-${id}`,
      url: toSafeWebUrl(`https://example.com/${id}`),
      title: `Source ${id}`,
      html,
      contentHash: `hash-${id}`,
      captureMethod,
      capturedAt: at,
      pdfHash: captureMethod === 'pdf_upload' ? 'a'.repeat(64) : null,
      pdfMeta:
        captureMethod === 'pdf_upload'
          ? { totalPages: 12, pageRange: { start: 3, end: 7 }, parser: 'pdfjs', filename: 'x.pdf', warnings: [] }
          : null,
    })
    .run()
}

const sentence = (i: number) => `Sentence number ${i} describes the motion of a body under a constant force.`
const filler = (i: number) => `Paragraph ${i} discusses routine background material about measurement units and notation.`.repeat(12)
const ids = (r: { hits: Array<{ blockId: string }> }) => r.hits.map((h) => h.blockId)

const sectionHtml = (title: string, paragraphs: Array<[string, string]>) =>
  `<section><h2>${title}</h2>${paragraphs.map(([id, text]) => `<p id="${id}">${text}</p>`).join('')}</section>`

await test('toMatch turns hostile strings into quoted FTS5 literals that run without a syntax error', () => {
  const cases: Array<[string, string | null]> = [
    ['C++', '"c"'],
    ['non-inertial', '("non" OR "inertial")'],
    ['E = mc^2', '("e" OR "mc" OR "2")'],
    ["gauss's", '"gauss"'],
    ['"x', '"x"'],
    ['NOT gate', '("not" OR "gate")'],
    ['AND OR NEAR', '"near"'],
    ['electro*', '"electro"*'],
    ['the', '"the"'],
    ['+++', null],
    ['', null],
  ]
  for (const [query, match] of cases) { assert.equal(toMatch(query)?.match ?? null, match, query) }

  const phrase = toMatch('"conservation of momentum" collision')
  assert.equal(phrase?.match, '"conservation of momentum" AND "collision"')
  assert.equal(phrase?.relaxed, '"conservation of momentum" OR "collision"')
  assert.deepEqual(toMatch('a b c d e f wave')?.terms, ['wave'])
  assert.equal(toMatch(Array.from({ length: 40 }, (_, i) => `word${i}`).join(' '))?.terms.length, 24)

  indexSource(source([block('p1', 's', 'A NOT gate inverts its input in C++ code, says Gauss.')], [top('s', 'Logic')]))
  for (const [query] of cases) {
    const fts = toMatch(query)
    if (fts) {
      assert.doesNotThrow(() => ftsRowids(fts.match), query)
      assert.doesNotThrow(() => ftsRowids(fts.relaxed), query)
    }
  }
  assert.equal(ftsRowids(toMatch('NOT gate')?.match ?? '').length, 1)
})

await test('searchText folds Unicode and names symbols, and mathTerms reads LaTeX and bare symbols', () => {
  assert.equal(searchText('CO₂'), 'CO2')
  assert.equal(searchText('x²'), 'x2')
  assert.equal(searchText('ﬁeld'), 'field')
  assert.equal(searchText('mo­mentum'), 'momentum')
  assert.equal(searchText('β-decay'), 'β beta -decay')
  assert.equal(searchText('∇ × B', 'Equation 2.7'), '∇ nabla × times B Equation 2.7')
  assert.equal(mathTerms(String.raw`Gauss: \( \nabla \cdot \mathbf{E}_0 \) holds`), 'nabla cdot e0')
  assert.equal(mathTerms(String.raw`\[\frac{q}{\varepsilon_{0}}\]`), 'q epsilon0')
  assert.equal(mathTerms('β-decay'), 'beta')
  assert.equal(mathTerms('plain prose'), '')
})

await test('triggers keep source_blocks_fts in step with inserts, updates, and deletes', () => {
  const docId = indexSource(source([block('p1', 's', 'Quasars emit enormous amounts of light.')], [top('s', 'Astronomy')]))
  const [row] = blocksOf(docId)
  assert.deepEqual(ftsRowids('"quasar"'), [row.id])

  db.update(sourceBlocks).set({ searchText: 'Pulsars spin quickly.' }).where(eq(sourceBlocks.id, row.id)).run()
  assert.deepEqual(ftsRowids('"quasar"'), [])
  assert.deepEqual(ftsRowids('"pulsar"'), [row.id])

  db.delete(sourceBlocks).where(eq(sourceBlocks.id, row.id)).run()
  assert.deepEqual(ftsRowids('"pulsar"'), [])
  assert.doesNotThrow(() => ftsCommand('integrity-check'))
})

await test('deleting a Web Source or a source_docs row cascades through sections, blocks, and FTS5', () => {
  const vocabBefore = vocabSize()
  webSource('cascade', sectionHtml('Waves', [['lgp-1', 'Zymurgical oscillations travel through brewing vats.']]))
  const docId = ensureWebSourceIndexed('cascade')
  assert.ok(docId)
  assert.equal(ftsRowids('"zymurgical"').length, 1)
  assert.ok((vocabSize() ?? 0) > (vocabBefore ?? 0))

  db.delete(webSources).where(eq(webSources.id, 'cascade')).run()
  assert.equal(docOf(docId), undefined)
  assert.equal(db.select().from(sourceSections).where(eq(sourceSections.docId, docId)).all().length, 0)
  assert.equal(blocksOf(docId).length, 0)
  assert.equal(ftsRowids('"zymurgical"').length, 0)
  assert.equal(vocabSize(), vocabBefore)
  assert.doesNotThrow(() => ftsCommand('integrity-check'))

  const direct = indexSource(source([block('p1', 's', 'Xylophonic resonance fills the hall.')], [top('s', 'Sound')]))
  db.delete(sourceDocs).where(eq(sourceDocs.id, direct)).run()
  assert.equal(blocksOf(direct).length, 0)
  assert.equal(ftsRowids('"xylophonic"').length, 0)
  assert.doesNotThrow(() => ftsCommand('rebuild'))
  assert.doesNotThrow(() => ftsCommand('integrity-check'))
  assert.equal(ftsRowids('"xylophonic"').length, 0)
})

await test('a Note on a section blocks deleting it, and a re-index that would delete it rolls back', () => {
  webSource('restrict', sectionHtml('Optics', [['lgp-1', 'Refraction bends light at a boundary between media.']]))
  const docId = ensureWebSourceIndexed('restrict')
  assert.ok(docId)
  const [section] = db.select().from(sourceSections).where(eq(sourceSections.docId, docId)).all()
  db.insert(notes).values({ id: 'n-restrict', webSourceId: 'restrict', text: 'note', createdAt: at, sourceSectionId: section.id }).run()

  assert.throws(() => db.delete(sourceDocs).where(eq(sourceDocs.id, docId)).run(), /FOREIGN KEY constraint failed/)
  const before = blocksOf(docId)
  db.update(webSources).set({ contentHash: 'changed' }).where(eq(webSources.id, 'restrict')).run()
  assert.throws(() => ensureWebSourceIndexed('restrict'), /FOREIGN KEY constraint failed/)
  assert.deepEqual(blocksOf(docId), before)
  assert.match(docOf(docId)?.contentVersion ?? '', /^hash-restrict\+/)
})

await test('indexSource does nothing when content and search versions match, and re-indexes when either changes', () => {
  const parsed = source([block('p1', 's', 'Entropy never decreases in an isolated system.')], [top('s', 'Thermodynamics')])
  const docId = indexSource(parsed)
  const first = { doc: docOf(docId), blocks: blocksOf(docId) }
  assert.equal(first.doc?.searchVersion, SEARCH_TEXT_VERSION)

  assert.equal(indexSource(parsed), docId)
  assert.deepEqual({ doc: docOf(docId), blocks: blocksOf(docId) }, first)

  const revised = { ...parsed, contentVersion: 'v2', blocks: [block('p1', 's', 'Entropy of an isolated system never decreases.')] }
  assert.equal(indexSource(revised), docId)
  assert.deepEqual(blocksOf(docId).map((b) => b.text), ['Entropy of an isolated system never decreases.'])
  assert.equal(docOf(docId)?.contentVersion, 'v2')

  db.update(sourceDocs).set({ searchVersion: SEARCH_TEXT_VERSION - 1 }).where(eq(sourceDocs.id, docId)).run()
  db.update(sourceBlocks).set({ searchText: 'stale' }).where(eq(sourceBlocks.docId, docId)).run()
  indexSource(revised)
  assert.equal(docOf(docId)?.searchVersion, SEARCH_TEXT_VERSION)
  assert.equal(blocksOf(docId)[0].searchText, 'Entropy of an isolated system never decreases.')
  assert.doesNotThrow(() => ftsCommand('integrity-check'))
})

await test('indexSource splits long blocks, drops short ones, and lays out nested sections', () => {
  const long = Array.from({ length: 120 }, (_, i) => sentence(i)).join('  ')
  const table = Array.from({ length: 150 }, (_, i) => `row ${i} | mass ${i} kg | speed ${i} m/s`).join('\n')
  const docId = indexSource(
    source(
      [
        block('intro', 'ch1', 'Chapter one introduces the laws of motion.'),
        block('long', 'ch1.1', long),
        block('tiny', 'ch1.1', 'Too short.'),
        block('eq', 'ch1.1', 'F=ma', { type: 'equation', label: '(1.1)' }),
        block('tbl', 'ch1.2', table, { type: 'table' }),
        block('ch2p', 'ch2', 'Chapter two covers energy and work in detail.'),
      ],
      [top('ch1', '1 Motion'), { key: 'ch1.1', parentKey: 'ch1', title: '1.1 Force' }, { key: 'empty', parentKey: 'ch1', title: '1.1b Aside' }, { key: 'ch1.2', parentKey: 'ch1', title: '1.2 Data' }, top('ch2', '2 Energy')],
    ),
  )
  const blocks = blocksOf(docId)
  const longPieces = blocks.filter((b) => b.blockId.startsWith('long'))
  assert.deepEqual(longPieces.map((b) => b.blockId), ['long', 'long~2', 'long~3'])
  assert.ok(longPieces.every((b) => b.text.length <= MAX_BLOCK_CHARS))
  assert.equal(longPieces.map((b) => b.text).join(' '), normalize(long))
  const tablePieces = blocks.filter((b) => b.blockId.startsWith('tbl'))
  assert.ok(tablePieces.length > 1)
  assert.ok(tablePieces.every((b) => b.text.length <= MAX_BLOCK_CHARS && /^row \d+ /.test(b.text)))
  assert.equal(tablePieces.map((b) => b.text).join(' '), normalize(table))
  assert.equal(blocks.some((b) => b.blockId === 'tiny'), false)
  assert.equal(blocks.find((b) => b.blockId === 'eq')?.searchText, 'F=ma (1.1)')
  assert.deepEqual(blocks.map((b) => b.ordinal), blocks.map((_, i) => i))
  assert.equal(blocks[1].heading, '1 Motion › 1.1 Force')

  const sections = db.select().from(sourceSections).where(eq(sourceSections.docId, docId)).orderBy(sourceSections.ordinal).all()
  const last = blocks.length - 1
  const tableStart = blocks.findIndex((b) => b.blockId === 'tbl')
  assert.deepEqual(
    sections.map((s) => [s.title, s.depth, s.firstBlockOrdinal, s.lastBlockOrdinal]),
    [
      ['1 Motion', 1, 0, last - 1],
      ['1.1 Force', 2, 1, tableStart - 1],
      ['1.1b Aside', 2, tableStart, tableStart - 1],
      ['1.2 Data', 2, tableStart, last - 1],
      ['2 Energy', 1, last, last],
    ],
  )
  assert.equal(sections[0].charCount, blocks.slice(0, last).reduce((n, b) => n + b.charCount, 0))
  assert.equal(sections[1].parentId, sections[0].id)
  assert.deepEqual(
    outline(docId, { depth: 1 }).map((s) => s.title),
    ['1 Motion', '2 Energy'],
  )
  assert.deepEqual(
    outline(docId, { sectionId: sections[0].id, depth: 1 }).map((s) => [s.title, s.blockCount]),
    [['1.1 Force', tableStart - 1], ['1.1b Aside', 0], ['1.2 Data', last - tableStart]],
  )
  const firstRead = readBlocks(docId, { sectionId: sections[1].id }, { maxChars: 100 })
  assert.deepEqual([firstRead.blocks.map((b) => b.blockId), firstRead.next], [['long'], 'long~2'])
  const wholeSection = readBlocks(docId, { sectionId: sections[1].id }, { maxChars: 1_000_000 })
  assert.deepEqual([wholeSection.blocks.map((b) => b.blockId), wholeSection.next], [['long', 'long~2', 'long~3', 'eq'], null])
  assert.deepEqual(readBlocks(docId, { blockId: 'eq' }, { before: 1 }).blocks.map((b) => b.blockId)[0], 'long~3')
})

await test('searchBlocks fuses queries with RRF and honors beforeOrd, sectionId, roles, exact, and unknown terms', () => {
  const docId = indexSource(
    source(
      [
        block('a', 'mech', 'Momentum is conserved when no external force acts on a system.'),
        block('b', 'mech', 'In elastic collisions both momentum and kinetic energy are conserved.'),
        block('c', 'mech', 'Kinetic energy depends on the square of the speed of a body.'),
        block('d', 'rel', 'Relativistic momentum grows without bound as speed nears c, so E = mc^2 matters.'),
        block('e', 'ex', 'Exercise: compute the momentum of a falling ball after two seconds.'),
      ],
      [top('mech', 'Mechanics'), top('rel', 'Relativity'), top('ex', 'Exercises', { role: 'exercises' })],
    ),
  )
  const scope = { docIds: [docId] }

  const fused = searchBlocks(scope, ['momentum conserved', 'kinetic energy collisions'])
  assert.equal(ids(fused)[0], 'b')
  assert.ok(fused.hits[0].score > fused.hits[1].score)
  assert.equal(ids(fused).includes('e'), false)
  assert.ok(ids(searchBlocks({ ...scope, includeRoles: ['exercises'] }, ['momentum'])).includes('e'))

  assert.deepEqual(ids(searchBlocks({ ...scope, beforeOrd: 2 }, ['momentum'])).sort(), ['a', 'b'])
  const relativity = db.select().from(sourceSections).where(eq(sourceSections.title, 'Relativity')).get()
  assert.deepEqual(ids(searchBlocks({ ...scope, sectionId: relativity?.id }, ['momentum'])), ['d'])

  assert.deepEqual(ids(searchBlocks(scope, ['mc^2'], { exact: true })), ['d'])
  assert.deepEqual(ids(searchBlocks(scope, ['MOMENTUM IS'], { exact: true })), ['a'])

  const unknown = searchBlocks(scope, ['collision zzyzx', 'café'])
  assert.deepEqual(unknown.unknownTerms, ['zzyzx', 'café'])
  assert.ok(ids(unknown).includes('b'))

  const relaxed = searchBlocks(scope, ['"momentum of light" kinetic'])
  assert.equal(relaxed.relaxed, true)
  assert.ok(relaxed.hits.length > 0)
  assert.equal(searchBlocks(scope, ['kinetic energy']).relaxed, false)
  assert.deepEqual(searchBlocks({ docIds: [] }, ['momentum']).hits, [])
})

await test('validateQuote checks observed blocks, then the named block, then an FTS5 phrase, then misses', () => {
  const docId = indexSource(
    source(
      [
        block('p1', 's', 'The photoelectric effect shows that light arrives in discrete quanta.'),
        block('p2', 's', 'Einstein explained the photoelectric effect in 1905 using light quanta.'),
      ],
      [top('s', 'Quantum')],
    ),
  )
  const observed = new Map([['seen', { text: 'A block the agent read: waves interfere.', heading: 'Quantum' }]])
  assert.deepEqual(validateQuote(docId, 'seen', 'waves  interfere', observed), { blockId: 'seen', quote: 'waves interfere', heading: 'Quantum' })
  assert.deepEqual(validateQuote(docId, 'p1', 'light arrives in discrete quanta'), {
    blockId: 'p1',
    quote: 'light arrives in discrete quanta',
    heading: 'Quantum',
  })
  assert.deepEqual(validateQuote(docId, 'p1', 'Einstein explained the photoelectric effect in 1905'), {
    blockId: 'p2',
    quote: 'Einstein explained the photoelectric effect in 1905',
    heading: 'Quantum',
  })
  assert.equal(validateQuote(docId, 'p1', 'Einstein invented the photoelectric effect'), null)
  assert.equal(validateQuote(docId, 'p1', '   '), null)
})

await test('ensureWebSourceIndexed indexes the paragraphs articleParagraphs finds, for web pages and PDFs', () => {
  const html =
    `<p id="lgp-0">The lead paragraph introduces this source in plain words.</p>` +
    sectionHtml('History', [['lgp-1', 'Early work on the topic began in the nineteenth century.'], ['lgp-2', 'Short.']]) +
    sectionHtml('Theory', [['lgp-3', 'The theory rests on two postulates about measurement.']]) +
    sectionHtml('History', [['lgp-4', 'A second history section repeats a heading title later on.']])
  for (const [id, method, kind, pageCount] of [
    ['web-parity', 'server_fetch', 'web', null],
    ['pdf-parity', 'pdf_upload', 'pdf', 5],
  ] as const) {
    webSource(id, html, method)
    const docId = ensureWebSourceIndexed(id)
    assert.ok(docId)
    assert.equal(ensureWebSourceIndexed(id), docId)
    assert.deepEqual(
      { kind: docOf(docId)?.kind, refKey: docOf(docId)?.refKey, webSourceId: docOf(docId)?.webSourceId, pageCount: docOf(docId)?.pageCount },
      { kind, refKey: `${kind}:${id}`, webSourceId: id, pageCount },
    )
    assert.deepEqual(
      blocksOf(docId).map((b) => ({ id: b.blockId, section: b.heading, text: b.text })),
      articleParagraphs(html),
    )
    assert.equal(db.select().from(sourceSections).where(eq(sourceSections.docId, docId)).all().length, 4)
  }
  assert.equal(ensureWebSourceIndexed('missing'), null)
})

await test('sourceWindow returns the judge Source byte for byte at or under INLINE_BUDGET_CHARS', async () => {
  const longParagraph = Array.from({ length: 100 }, (_, i) => `Clause ${i} of the long paragraph explains a detail.`).join(' ')
  const html = sectionHtml('Overview', [['lgp-1', 'A short opening paragraph for the web page.'], ['lgp-2', longParagraph]])
  webSource('window-web', html)
  const docId = ensureWebSourceIndexed('window-web')
  assert.ok(docId)
  assert.ok(blocksOf(docId).some((b) => b.blockId === 'lgp-2~2'))
  const expected = loadWebSource('window-web')
  assert.ok(expected)
  const actual = sourceWindow(docId, ['anything'])
  assert.deepEqual(actual, expected)
  assert.equal(actual && renderSource(actual), renderSource(expected))

  db.insert(articles)
    .values({ title: 'Momentum', html: sectionHtml('Definition', [['mwA', 'Momentum is the product of mass and velocity.']]), canonicalUrl: 'u', fetchedAt: at, revision: 123 })
    .run()
  const wikiId = await ensureWikipediaIndexed('momentum')
  assert.ok(wikiId)
  assert.equal(docOf(wikiId)?.refKey, 'wikipedia:Momentum')
  assert.match(docOf(wikiId)?.contentVersion ?? '', /^123\+[0-9a-f]{16}$/)
  const [wiki] = await loadSources(['Momentum'])
  assert.deepEqual(sourceWindow(wikiId, []), wiki)
  assert.equal(sourceWindow('missing', []), null)
})

await test('loadWebSource sends a Web Source over INLINE_BUDGET_CHARS as its head without a query and as a window with one', () => {
  const fact = 'Entropy production vanishes only for a reversible process in an isolated system.'
  const html = [
    sectionHtml('Overview', [['lgp-0', 'This page surveys classical thermodynamics for engineers.']]),
    sectionHtml('Details', Array.from({ length: 90 }, (_, i): [string, string] => [`lgp-${i + 1}`, i === 85 ? `${fact} ${filler(i)}` : filler(i)])),
  ].join('')
  webSource('long-web', html)
  const all = articleParagraphs(html)
  assert.ok(all.slice(0, 86).reduce((n, p) => n + p.text.length, 0) > 80_000)

  const head = loadWebSource('long-web')
  let total = 0
  assert.deepEqual(head, {
    title: 'Source long-web',
    revision: null,
    paragraphs: all.filter((p) => (total += p.text.length) <= INLINE_BUDGET_CHARS),
    webSourceId: 'long-web',
    contentHash: 'hash-long-web',
  })
  assert.equal(db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, 'long-web')).get(), undefined)

  const window = loadWebSource('long-web', ['Is entropy production zero for a reversible process?'])
  assert.ok(window)
  const windowIds = window.paragraphs.map((p) => p.id)
  assert.deepEqual([window.webSourceId, window.contentHash, window.window, windowIds[0]], ['long-web', 'hash-long-web', 'section', 'lgp-0'])
  assert.ok(['lgp-85', 'lgp-86', 'lgp-87'].every((id) => windowIds.includes(id)))
  assert.ok(window.paragraphs.reduce((n, p) => n + p.text.length, 0) <= INLINE_BUDGET_CHARS)
  for (const p of window.paragraphs) {
    assert.deepEqual(p, all.find((q) => q.id === p.id))
    assert.deepEqual(locatePassage(p.id, p.text, [window]), { articleTitle: 'Source long-web', sectionTitle: p.section, paragraphId: p.id, quote: p.text, webSourceId: 'long-web' })
  }
})

await test('sourceWindow above INLINE_BUDGET_CHARS keeps the lead section and query hits with neighbors, in order', () => {
  const blocks = [
    block('lead', 'lead', 'The lead section summarizes the whole book in one paragraph.'),
    ...Array.from({ length: 120 }, (_, i) => block(`f${i}`, 'body', i === 90 ? `Superconductivity appears below a critical temperature. ${filler(i)}` : filler(i))),
  ]
  const docId = indexSource(source(blocks, [top('lead', 'Lead'), top('body', 'Body')], { kind: 'wikipedia', contentVersion: '77' }))
  assert.ok((docOf(docId)?.charCount ?? 0) > INLINE_BUDGET_CHARS)

  const window = sourceWindow(docId, ['superconductivity'])
  assert.ok(window)
  const windowIds = window.paragraphs.map((p) => p.id)
  assert.equal(window.revision, 77)
  assert.equal(windowIds[0], 'lead')
  assert.ok(['f89', 'f90', 'f91'].every((id) => windowIds.includes(id)))
  assert.ok(window.paragraphs.reduce((n, p) => n + p.text.length, 0) <= INLINE_BUDGET_CHARS)
  const ordinals = windowIds.map((id) => blocksOf(docId).findIndex((b) => b.blockId === id))
  assert.deepEqual(ordinals, ordinals.toSorted((a, b) => a - b))

  const head = sourceWindow(docId, [])
  assert.deepEqual(head?.paragraphs.slice(0, 3).map((p) => p.id), ['lead', 'f0', 'f1'])
})

// A nested book above INLINE_BUDGET_CHARS: front matter, chapter 1 with a short, a small, a
// huge (> 24,000 chars), and a normal section, then chapter 2 with a block split into pieces.
const prose = (tag: string, i: number, n = 900) => {
  const unit = `${tag} paragraph ${i} covers routine measured quantities and their units in plain language. `
  return unit.repeat(Math.ceil(n / unit.length)).slice(0, n).trim()
}
const longText = [
  'Kinetic energy grows with the square of speed.',
  ...Array.from({ length: 118 }, (_, i) => sentence(i)),
  'Entropy measures the disorder of a closed system.',
].join(' ')
const bookId = indexSource(
  source(
    [
      block('pre', 'fm', 'This preface thanks the reviewers who read early drafts of the book.'),
      block('c1i', 'ch1', prose('intro', 0, 600)),
      block('v1', 's11', 'Velocity is the rate of change of displacement with respect to time.'),
      block('v2', 's11', prose('velocity', 2, 800)),
      block('a1', 's12', prose('acceleration', 1)),
      block('a2', 's12', prose('acceleration', 2)),
      ...Array.from({ length: 40 }, (_, i) =>
        block(
          `m${i}`,
          's13',
          i === 30
            ? `Gyroscopic precession turns the spin axis slowly. ${prose('forces', i, 850)}`
            : i === 5
              ? `Newton wrote F = m a for a constant mass. ${prose('forces', i, 850)}`
              : prose('forces', i),
          { pageStart: 10 + Math.floor(i / 4), pageEnd: 10 + Math.floor(i / 4) },
        ),
      ),
      ...Array.from({ length: 10 }, (_, i) => block(`t${i}`, 's14', i === 3 ? `Torque twists a lever about its pivot. ${prose('turning', i, 850)}` : prose('turning', i))),
      block('long', 'ch2', longText),
      ...Array.from({ length: 30 }, (_, i) => block(`e${i}`, 'ch2', prose('energy', i, 1000))),
    ],
    [
      top('fm', 'Preface', { role: 'front_matter' }),
      top('ch1', '1 Motion'),
      { key: 's11', parentKey: 'ch1', title: '1.1 Velocity' },
      { key: 's12', parentKey: 'ch1', title: '1.2 Acceleration' },
      { key: 's13', parentKey: 'ch1', title: '1.3 Forces', pageStart: 10, pageEnd: 19 },
      { key: 's14', parentKey: 'ch1', title: '1.4 Torque' },
      top('ch2', '2 Energy'),
    ],
  ),
)
const bookSection = (title: string) => {
  const row = db.select().from(sourceSections).where(eq(sourceSections.title, title)).all().find((s) => s.docId === bookId)
  assert.ok(row, title)
  return row.id
}
const bookBlock = (blockId: string) => {
  const row = blocksOf(bookId).find((b) => b.blockId === blockId)
  assert.ok(row, blockId)
  return row
}
const range = (prefix: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`)
const windowIds = (s: { paragraphs: Array<{ id: string }> } | null) => s?.paragraphs.map((p) => p.id) ?? []
const windowChars = (s: { paragraphs: Array<{ text: string }> } | null) => s?.paragraphs.reduce((n, p) => n + p.text.length, 0) ?? 0

await test('sourceWindow leads with the first body section, never front matter, and cites a split block by its base ID', () => {
  assert.ok((docOf(bookId)?.charCount ?? 0) > INLINE_BUDGET_CHARS)
  const window = sourceWindow(bookId, ['lever pivot'])
  assert.deepEqual(windowIds(window).slice(0, 4), ['c1i', 't2', 't3', 't4'])
  assert.equal(windowIds(window).includes('pre'), false)

  const pieces = blocksOf(bookId).filter((b) => b.blockId.startsWith('long'))
  assert.deepEqual(pieces.map((b) => b.blockId), ['long', 'long~2', 'long~3'])
  const entropy = sourceWindow(bookId, ['entropy disorder'])
  assert.ok(entropy)
  assert.equal(windowIds(entropy).indexOf('e0'), windowIds(entropy).indexOf('long') + 1)
  const joined = entropy.paragraphs.find((p) => p.id === 'long')
  assert.equal(joined?.text, `${pieces[1].text} ${pieces[2].text}`)
  assert.ok(windowIds(entropy).every((id) => !id.includes('~')))
})

const expected = (quote: string) => ({ blockId: 'long', quote, heading: '2 Energy' })

await test('validateQuote accepts a base block ID or any ~n piece and cites the base ID', () => {
  const pieces = blocksOf(bookId).filter((b) => b.blockId.startsWith('long'))
  const inThird = 'Entropy measures the disorder of a closed system.'
  const spanning = `${pieces[1].text.slice(-30)} ${pieces[2].text.slice(0, 30)}`
  assert.deepEqual(validateQuote(bookId, 'long', inThird), expected(inThird))
  assert.deepEqual(validateQuote(bookId, 'long~3', inThird), expected(inThird))
  assert.deepEqual(validateQuote(bookId, 'long~2', spanning), expected(normalize(spanning)))
  assert.deepEqual(validateQuote(bookId, 'long~3', inThird, new Map([['long~3', { text: pieces[2].text, heading: '2 Energy' }]])), expected(inThird))
})

await test('sectionWindow takes a normal section whole, plus same-chapter hits with one neighbor', () => {
  const window = sectionWindow(bookId, { sectionId: bookSection('1.4 Torque'), queries: ['gyroscopic precession'] })
  assert.equal(window?.window, 'section')
  assert.deepEqual(windowIds(window), [...range('m', 29, 31), ...range('t', 0, 9)])
  assert.equal(window?.title, 'Physics')
})

await test('sectionWindow puts the parent intro and the preceding sibling before a section under 6,000 chars', () => {
  const window = sectionWindow(bookId, { sectionId: bookSection('1.2 Acceleration'), queries: ['acceleration'] })
  assert.deepEqual(windowIds(window), ['c1i', 'v1', 'v2', 'a1', 'a2', 'm0'])
})

await test('sectionWindow reads a huge section around the reading position, 2:1 toward earlier blocks, plus in-section hits', () => {
  const s13 = bookSection('1.3 Forces')
  const expected = [...range('m', 12, 23), ...range('m', 28, 32)]
  const byBlock = sectionWindow(bookId, { readingBlockId: 'm20', queries: ['gyroscopic precession'] })
  assert.deepEqual(windowIds(byBlock), expected)
  assert.ok(windowChars(byBlock) <= 24_000)
  assert.deepEqual(windowIds(sectionWindow(bookId, { sectionId: s13, page: 15, queries: ['gyroscopic precession'] })), expected)
  assert.deepEqual(windowIds(sectionWindow(bookId, { page: 15, queries: ['gyroscopic precession'] })), expected)
  assert.deepEqual(windowIds(sectionWindow(bookId, { sectionId: s13, queries: [] })), range('m', 0, 12))
})

await test('sectionWindow falls back to sourceWindow capped at 36,000 chars when nothing names a section', () => {
  const fallback = sectionWindow(bookId, { queries: ['entropy disorder'] })
  assert.equal(fallback?.window, 'section')
  assert.ok(windowChars(fallback) <= 36_000)
  assert.equal(windowIds(fallback)[0], 'c1i')
  assert.ok(windowIds(fallback).includes('long'))
  assert.deepEqual(sectionWindow(bookId, { sectionId: 999_999, readingBlockId: 'nope', page: 999, queries: ['entropy disorder'] }), fallback)
  assert.equal(sectionWindow('missing', { queries: [] }), null)
})

const wideId = indexSource(
  source(
    Array.from({ length: 10 }, (_, c) =>
      Array.from({ length: 20 }, (_, s) => block(`w${c}-${s}`, `c${c}s${s}`, `Wide chapter ${c} subsection ${s} holds one short paragraph.`)),
    ).flat(),
    Array.from({ length: 10 }, (_, c) => [
      top(`c${c}`, `Chapter ${c}`),
      ...Array.from({ length: 20 }, (_, s) => ({ key: `c${c}s${s}`, parentKey: `c${c}`, title: `Subsection ${c}.${s}` })),
    ]).flat(),
    { title: 'Wide' },
  ),
)

await test('the search tool returns capped, renderSource-formatted hits and records short blocks as observed', () => {
  const tools = createSourceTools({ docs: [bookId] })
  try {
    const short = tools.handlers.search({ queries: ['displacement'] })
    assert.match(short, /^<search hits="1" relaxed="false" budget_left="calls=11 chars=60000">/)
    assert.match(short, /<hit doc="d1">\n<article title="Physics">\n## 1 Motion › 1\.1 Velocity\n\[v1\] Velocity is the rate/)
    assert.deepEqual(tools.observedBlocks.get('v1'), { text: bookBlock('v1').text, heading: '1 Motion › 1.1 Velocity' })

    assert.match(tools.handlers.search({ queries: ['gyroscopic precession'] }), /\[m30\] Gyroscopic/)
    assert.equal(tools.observedBlocks.has('m30'), false)
    assert.match(tools.handlers.search({ queries: ['kinetic'] }), /\[long\] Kinetic energy[^\n]*\.\.\. \[cut; read this block for the rest\]/)
    assert.match(tools.handlers.search({ queries: ['gyroscopic'], beforeOrd: bookBlock('m30').ordinal }), /^<search hits="0"/)
    assert.match(tools.handlers.search({ queries: ['gyroscopic zzyzxq'] }), /unknown_terms="zzyzxq"/)
    assert.match(tools.handlers.search({ queries: ['F = m a'], exact: true }), /\[m5\] Newton wrote F = m a/)
    assert.match(tools.handlers.search({ queries: ['forces paragraph'], limit: 2 }), /^<search hits="2"/)
    const capped = tools.handlers.search({ queries: ['forces paragraph routine'], limit: 12 })
    assert.ok(capped.length <= TOOL_RESULT_CHARS)
    assert.ok((capped.match(/<hit /g) ?? []).length < 12)
    assert.match(capped, /<\/search>$/)
  } finally {
    tools.close()
  }
})

await test('the read tool pages whole blocks with <next> and <end/>, and cites split pieces by their base ID', () => {
  const tools = createSourceTools({ docs: [bookId] })
  try {
    const first = tools.handlers.read({ sectionId: bookSection('1.3 Forces') })
    const left = blocksOf(bookId).filter((b) => b.ordinal >= bookBlock('m8').ordinal && b.ordinal <= bookBlock('m39').ordinal)
    assert.deepEqual([...first.matchAll(/^\[(m\d+)\]/gm)].map((m) => m[1]), range('m', 0, 7))
    assert.match(first, new RegExp(`<next blockId="m8" section_chars_left="${left.reduce((n, b) => n + b.charCount, 0)}"/>\n</read>$`))
    assert.ok(range('m', 0, 7).every((id) => tools.observedBlocks.get(id)?.text === bookBlock(id).text))

    const next = tools.handlers.read({ blockId: 'm8', before: 1 })
    assert.match(next, /^<read doc="d1">\n<article title="Physics">\n## 1 Motion › 1\.3 Forces\n\[m7\]/)
    assert.match(tools.handlers.read({ blockId: 'e29' }), /\[e29\][^\n]*\n<\/article>\n<end\/>\n<\/read>$/)

    const piece = tools.handlers.read({ blockId: 'long~3' })
    assert.match(piece, /\[long\] [^\n]*Entropy measures/)
    assert.equal(piece.includes('long~3'), false)
    assert.equal(tools.observedBlocks.get('long~3')?.text, bookBlock('long~3').text)
    assert.deepEqual(validateQuote(bookId, 'long~3', 'Entropy measures the disorder', tools.observedBlocks), {
      blockId: 'long',
      quote: 'Entropy measures the disorder',
      heading: '2 Energy',
    })

    assert.equal(tools.handlers.read({ blockId: 'm1', sectionId: 1 }), 'Give exactly one of blockId or sectionId.')
    assert.equal(tools.handlers.read({}), 'Give exactly one of blockId or sectionId.')
    assert.equal(tools.handlers.read({ blockId: 'nope' }), 'No block "nope" in d1.')
  } finally {
    tools.close()
  }
})

await test('the outline tool lists sections and drops a depth when it would pass 150 lines', () => {
  const tools = createSourceTools({ docs: [bookId, wideId] })
  try {
    const book = tools.handlers.outline({ doc: 'd1' })
    assert.match(book, /^<outline doc="d1" title="Physics">\n\[section \d+\] Preface \{front_matter\} \(\d+ chars, 1 blocks\)\n\[section \d+\] 1 Motion/)
    assert.match(book, new RegExp(`\n  \\[section ${bookSection('1.3 Forces')}\\] 1\\.3 Forces \\(pp\\. 10-19, \\d+ chars, 40 blocks\\)`))
    const chapter = tools.handlers.outline({ doc: 'd1', sectionId: bookSection('1 Motion'), depth: 1 })
    assert.deepEqual([...chapter.matchAll(/\] (1\.\d \w+)/g)].map((m) => m[1]), ['1.1 Velocity', '1.2 Acceleration', '1.3 Forces', '1.4 Torque'])

    const wide = tools.handlers.outline({ doc: 'd2' })
    assert.equal(wide.split('\n').length, 12)
    assert.equal(/\n {2}\[section/.test(wide), false)
    assert.equal(tools.handlers.outline({ doc: 'd2', depth: 1 }), wide)
  } finally {
    tools.close()
  }
})

await test('the tools name documents only by alias and keep each read inside its own document', () => {
  const tools = createSourceTools({ docs: [bookId, wideId] })
  try {
    const outputs = [
      tools.handlers.read({ sectionId: bookSection('1.1 Velocity') }),
      tools.handlers.read({ doc: 'd3', blockId: 'v1' }),
      tools.handlers.read({ doc: 'd2', sectionId: bookSection('1.1 Velocity') }),
      tools.handlers.read({ doc: 'd2', blockId: 'v1' }),
      tools.handlers.outline({ doc: 'd2', sectionId: bookSection('1 Motion') }),
      tools.handlers.search({ queries: ['displacement', 'subsection'], limit: 12 }),
      tools.handlers.search({ doc: 'd2', queries: ['displacement'] }),
    ]
    assert.deepEqual(outputs.slice(0, 5), [
      'Name a doc: d1, d2.',
      'Unknown doc "d3". Use one of: d1, d2.',
      `No section ${bookSection('1.1 Velocity')} in d2.`,
      'No block "v1" in d2.',
      `Section ${bookSection('1 Motion')} has no subsections in d2.`,
    ])
    assert.match(outputs[5], /<hit doc="d1">[\s\S]*<hit doc="d2">/)
    assert.match(outputs[6], /^<search hits="0"/)
    assert.ok(outputs.every((o) => !o.includes(bookId) && !o.includes(wideId)))
  } finally {
    tools.close()
  }
})

await test('the tools stop querying once 12 calls or 60,000 chars are used, and report what they used', () => {
  const tools = createSourceTools({ docs: [bookId] })
  try {
    assert.deepEqual(tools.extraOptions.allowedTools, SOURCE_TOOL_NAMES)
    assert.deepEqual(SOURCE_TOOL_NAMES, ['mcp__sources__search', 'mcp__sources__read', 'mcp__sources__outline'])
    assert.equal(tools.extraOptions.maxTurns, TOOL_MAX_TURNS)
    assert.equal(TOOL_MAX_TURNS, 16)
    assert.equal(tools.extraOptions.mcpServers?.sources.name, 'sources')
    const results = Array.from({ length: TOOL_BUDGET_CALLS + 1 }, () => tools.handlers.outline({}))
    assert.ok(results.slice(0, TOOL_BUDGET_CALLS).every((r) => r.startsWith('<outline')))
    assert.equal(results.at(-1), BUDGET_USED)
    assert.equal(tools.getStats().calls, TOOL_BUDGET_CALLS)
    assert.deepEqual(tools.extraOptions.telemetry?.(), { 'agent.tool_calls': 12, 'agent.tool_chars': tools.getStats().chars })
  } finally {
    tools.close()
  }

  const reader = createSourceTools({ docs: [bookId] })
  try {
    const reads = Array.from({ length: TOOL_BUDGET_CALLS }, () => reader.handlers.read({ sectionId: bookSection('1.3 Forces') }))
    const stop = reads.indexOf(BUDGET_USED)
    assert.ok(stop > 0 && stop < TOOL_BUDGET_CALLS, `stopped at ${stop}`)
    assert.ok(reads.slice(stop).every((r) => r === BUDGET_USED))
    assert.equal(reader.getStats().calls, stop)
    assert.ok(reader.getStats().chars >= 60_000)
    assert.equal(reader.handlers.search({ queries: ['gyroscopic'] }), BUDGET_USED)
  } finally {
    reader.close()
  }
})

await test('the tools read through a read-only connection that close() shuts', () => {
  const readOnly = openReadOnlyIndex()
  assert.equal(readOnly.readonly, true)
  assert.throws(() => readOnly.prepare('DELETE FROM source_blocks').run(), /readonly/i)
  readOnly.close()

  const tools = createSourceTools({ docs: [bookId] })
  tools.close()
  assert.doesNotThrow(() => tools.close())
  assert.throws(() => tools.handlers.outline({}), /not open/)
  assert.ok(blocksOf(bookId).length > 0)
})

await test('buildSeedPrompt gives the outline, the top hits with neighbors, the checked section, and the asked-in section', () => {
  const seed = buildSeedPrompt(bookId, 'gyroscopic precession', {
    alreadyChecked: { path: '1 Motion › 1.4 Torque', full: true },
    focusSectionId: bookSection('1.1 Velocity'),
  })
  assert.match(seed, /^<source doc="d1" title="Physics">\n<outline>\n\[section \d+\] Preface/)
  assert.match(seed, /\n {2}\[section \d+\] 1\.3 Forces/)
  assert.match(seed, /<top_search_hits>\n<article title="Physics">\n## 1 Motion › 1\.3 Forces\n\[m29\][^\n]*\n\[m30\][^\n]*\n\[m31\]/)
  assert.match(seed, /<already_checked>The section "1 Motion › 1\.4 Torque" was already read in full/)
  assert.match(seed, /<asked_in_section>\n<article title="Physics">\n## 1 Motion › 1\.1 Velocity\n\[v1\]/)
  assert.ok(seed.endsWith('</source>'))
  assert.equal(seed.includes(bookId), false)

  const wide = buildSeedPrompt(wideId, 'subsection')
  assert.equal(/\n {2}\[section/.test(wide), false)
  assert.ok(wide.length < 6000 + 12_000 + 500)
})

await test('sourceWindow leads with the first non-empty section, capped so a late search hit always fits', () => {
  const fact = 'Cryogenic helium boils at four kelvin under one atmosphere.'
  const headed = indexSource(
    source(
      [
        block('open', 'c1', 'Chapter one opens with an overview of low temperature physics.'),
        ...Array.from({ length: 80 }, (_, i) => block(`h${i}`, 'c2', i === 75 ? `${fact} ${filler(i)}` : filler(i))),
      ],
      [top('root', 'Introduction'), top('c1', '1 Overview'), top('c2', '2 Methods')],
    ),
  )
  const window = sourceWindow(headed, ['helium boils'])
  assert.equal(windowIds(window)[0], 'open')
  assert.ok(['h74', 'h75', 'h76'].every((id) => windowIds(window).includes(id)))

  // One section of about 80,000 chars: the whole lead used to fill the window and drop every hit.
  const oneSection = indexSource(
    source(Array.from({ length: 80 }, (_, i) => block(`o${i}`, 'all', i === 75 ? `${fact} ${filler(i)}` : filler(i))), [top('all', 'Introduction')], {
      kind: 'web',
    }),
  )
  const long = sourceWindow(oneSection, ['helium boils'])
  assert.equal(windowIds(long)[0], 'o0')
  assert.ok(windowIds(long).includes('o75'))
  assert.ok(windowChars(long) <= INLINE_BUDGET_CHARS)
  assert.ok(windowChars({ paragraphs: long?.paragraphs.filter((p) => Number(p.id.slice(1)) < 70) ?? [] }) <= 12_000)
})

await test('a PDF judge Source holds only the blocks its reader shows: no references, exercises, or tables', () => {
  const blocks = [
    block('para', 'body', 'Heat flows from a hotter body to a colder one.'),
    block('item', 'body', 'Conduction moves heat through direct contact.', { type: 'list_item' }),
    block('eqn', 'body', 'Q = m c Delta T for a body without phase change', { type: 'equation' }),
    block('tbl', 'body', 'metal | conductivity\ncopper | 401', { type: 'table' }),
    block('cap', 'body', 'Figure 1.1 shows a heat flow diagram for a rod.', { type: 'caption' }),
    block('ex', 'body', 'Exercise 1.1 Compute the heat that melts one gram of ice.', { calloutKind: 'exercise' }),
    block('ex2', 'body', 'Example 1.2 Heat that warms a cup of water by ten degrees.', { calloutKind: 'example' }),
    block('app', 'app', 'Appendix A lists specific heats of common materials.'),
    block('ref', 'refs', 'Fourier, J. The Analytical Theory of Heat. Paris, 1822.'),
  ]
  const sections = [top('body', '1 Heat'), top('app', 'A Tables', { role: 'appendix' }), top('refs', 'References', { role: 'references' })]
  const pdf = indexSource(source(blocks, sections))
  assert.deepEqual(windowIds(sourceWindow(pdf, [])), ['para', 'item', 'eqn', 'ex2', 'app'])
  const window = sectionWindow(pdf, { sectionId: db.select().from(sourceSections).where(eq(sourceSections.docId, pdf)).get()?.id, queries: [] })
  assert.deepEqual(windowIds(window), ['para', 'item', 'eqn', 'ex2'])

  const web = indexSource(source(blocks, sections, { kind: 'web' }))
  assert.deepEqual(windowIds(sourceWindow(web, [])), blocks.map((b) => b.id))
})

await test('appendix and glossary sections are searchable, and sectionWindow keeps an appendix subsection', () => {
  const docId = indexSource(
    source(
      [
        block('b1', 'body', 'The body chapter explains thermal expansion of solids.'),
        block('a1', 'app', 'Appendix A collects the derivations used in the text.'),
        block('a2', 'app1', 'Boltzmann constant tables appear in this appendix subsection.'),
        block('g1', 'gloss', 'Enthalpy: the heat content of a system at constant pressure.'),
        block('x1', 'ex', 'Practice problem on Boltzmann statistics for a two-level system.'),
      ],
      [
        top('body', '1 Expansion'),
        top('app', 'A Derivations', { role: 'appendix' }),
        { key: 'app1', parentKey: 'app', title: 'A.1 Constants', role: 'appendix' },
        top('gloss', 'Glossary', { role: 'glossary' }),
        top('ex', 'Problems', { role: 'exercises' }),
      ],
    ),
  )
  const sectionId = (key: string) => db.select().from(sourceSections).where(eq(sourceSections.docId, docId)).all().find((s) => s.sectionKey === key)?.id
  assert.deepEqual(ids(searchBlocks({ docIds: [docId] }, ['boltzmann'])), ['a2'])
  assert.deepEqual(ids(searchBlocks({ docIds: [docId] }, ['enthalpy'])), ['g1'])
  assert.deepEqual(ids(searchBlocks({ docIds: [docId], sectionId: sectionId('ex') }, ['boltzmann'])), ['x1'])
  // A small section: its own blocks and subsections, after the tail of the preceding sibling.
  assert.deepEqual(windowIds(sectionWindow(docId, { sectionId: sectionId('app'), queries: [] })), ['b1', 'a1', 'a2'])
})

await test('the read tool keeps every result within 8,000 chars and the session within 60,000, and always includes blockId', () => {
  const tools = createSourceTools({ docs: [bookId, wideId] })
  try {
    // 200 one-paragraph subsections: each block renders with its own heading line.
    const wide = tools.handlers.read({ doc: 'd2', blockId: 'w0-0' })
    assert.ok(wide.length <= TOOL_RESULT_CHARS, `${wide.length}`)
    assert.match(wide, /<next blockId="w\d-\d+" section_chars_left="\d+"\/>\n<\/read>$/)

    const behind = tools.handlers.read({ doc: 'd1', blockId: 'm20', before: 10 })
    const read = [...behind.matchAll(/^\[(m\d+)\]/gm)].map((m) => m[1])
    assert.ok(read.includes('m20'), read.join(' '))
    assert.ok(read.some((id) => Number(id.slice(1)) < 20) && read.some((id) => Number(id.slice(1)) > 20), read.join(' '))
    assert.ok(behind.length <= TOOL_RESULT_CHARS)
  } finally {
    tools.close()
  }

  const reader = createSourceTools({ docs: [bookId, wideId] })
  try {
    const outputs = Array.from({ length: TOOL_BUDGET_CALLS }, (_, i) => reader.handlers.read({ doc: i % 2 ? 'd1' : 'd2', blockId: i % 2 ? 'm0' : 'w0-0', before: 10 }))
    const counted = outputs.filter((o) => o !== BUDGET_USED)
    assert.ok(counted.length < outputs.length)
    assert.ok(counted.every((o) => o.length <= TOOL_RESULT_CHARS))
    assert.ok(counted.reduce((n, o) => n + o.length, 0) <= 60_000)
    assert.ok(reader.getStats().chars <= 60_000)
  } finally {
    reader.close()
  }
})

await test('the search tool names a split piece by its own ID, so read starts at that piece', () => {
  const tools = createSourceTools({ docs: [bookId] })
  try {
    const hit = tools.handlers.search({ queries: ['entropy disorder'] })
    assert.match(hit, /\[long~3\] [^\n]*Entropy measures/)
    assert.match(tools.handlers.read({ blockId: 'long~3' }), /Entropy measures the disorder/)
    assert.deepEqual(validateQuote(bookId, 'long~3', 'Entropy measures the disorder', tools.observedBlocks), expected('Entropy measures the disorder'))
  } finally {
    tools.close()
  }
})

await test('validateQuote finds a quote across a split seam even when the wrong block is cited', () => {
  const pieces = blocksOf(bookId).filter((b) => b.blockId.startsWith('long'))
  const quote = `${pieces[1].text.split(' ').slice(-12).join(' ')} ${pieces[2].text.split(' ').slice(0, 5).join(' ')}`
  assert.ok(!pieces.some((p) => p.text.includes(quote)))
  assert.deepEqual(validateQuote(bookId, 'c1i', quote), expected(quote))
})

await test('exact search folds case for non-ASCII letters', () => {
  const docId = indexSource(
    source(
      [block('fr', 's', 'Bergson called the creative force élan vital in his essay.'), block('gr', 's', 'The energy change ΔE equals heat added minus work done.')],
      [top('s', 'Terms')],
    ),
  )
  const scope = { docIds: [docId] }
  assert.deepEqual(ids(searchBlocks(scope, ['Élan VITAL'], { exact: true })), ['fr'])
  assert.deepEqual(ids(searchBlocks(scope, ['δe equals'], { exact: true })), ['gr'])
  const tools = createSourceTools({ docs: [docId] })
  try {
    assert.match(tools.handlers.search({ queries: ['ÉLAN'], exact: true }), /\[fr\] Bergson/)
  } finally {
    tools.close()
  }
})

const capturedPage = (term: string) =>
  `<html><head><title>Cryogenics | Blog</title></head><body><article><h1>Cryogenics</h1><p>${`Cryogenics studies matter far below room temperature, where ${term} behaves strangely. `.repeat(6)}</p></article></body></html>`

await test('capturing a Web Source indexes it, and recapturing a changed page replaces its search terms', async () => {
  const url = 'https://blog.example.com/cryogenics'
  const first = await captureWebSource({ url, html: capturedPage('quixotium') })
  const docId = db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, first.source.id)).get()?.id
  assert.ok(docId)
  assert.deepEqual(ids(searchBlocks({}, ['quixotium'])).length > 0, true)

  const second = await captureWebSource({ url, html: capturedPage('zorbinium') })
  assert.equal(second.source.id, first.source.id)
  assert.equal(second.pageChanged, true)
  assert.deepEqual(searchBlocks({}, ['quixotium']).hits, [])
  assert.ok(searchBlocks({}, ['zorbinium']).hits.every((h) => h.docId === docId))
  assert.ok(searchBlocks({}, ['zorbinium']).hits.length > 0)

  const [section] = db.select().from(sourceSections).where(eq(sourceSections.docId, docId)).all()
  const [readingBlock] = blocksOf(docId)
  const { note } = await captureWebSourceNote({
    url,
    text: 'Cryogenics is about cold matter.',
    nodeIds: [],
    sourceSectionId: section.id,
    sourcePage: 3,
    readingBlockId: readingBlock.blockId,
  })
  assert.deepEqual([note.sourceSectionId, note.sourcePage, note.readingBlockId], [section.id, 3, readingBlock.blockId])
  const otherSection = db.select().from(sourceSections).where(eq(sourceSections.docId, bookId)).get()?.id
  await assert.rejects(captureWebSourceNote({ url, text: 'Wrong section.', nodeIds: [], sourceSectionId: otherSection }), WebSourceInputError)

  const fresh = await captureWebSourceNote({ url: 'https://blog.example.com/fresh', previewId: undefined, text: 'A new page.', nodeIds: [] }, {
    fetchPage: async (u) => ({ url: u, html: capturedPage('glimmerium') }),
  })
  assert.ok(db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, fresh.source.id)).get())
  assert.ok(searchBlocks({}, ['glimmerium']).hits.length > 0)
})
