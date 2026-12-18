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
const { loadSources, renderSource } = await import('./judge.ts')
const { loadWebSource } = await import('./webSources.ts')
const index = await import('./sourceIndex.ts')
const {
  ensureWebSourceIndexed,
  ensureWikipediaIndexed,
  indexSource,
  INLINE_BUDGET_CHARS,
  MAX_BLOCK_CHARS,
  mathTerms,
  outline,
  readBlocks,
  SEARCH_TEXT_VERSION,
  searchBlocks,
  searchText,
  sourceWindow,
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
  assert.equal(docOf(docId)?.contentVersion, 'hash-restrict')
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
  const observed = new Map([['seen', 'A block the agent read: waves interfere.']])
  assert.deepEqual(validateQuote(docId, 'seen', 'waves  interfere', observed), { blockId: 'seen', quote: 'waves interfere' })
  assert.deepEqual(validateQuote(docId, 'p1', 'light arrives in discrete quanta'), { blockId: 'p1', quote: 'light arrives in discrete quanta' })
  assert.deepEqual(validateQuote(docId, 'p1', 'Einstein explained the photoelectric effect in 1905'), {
    blockId: 'p2',
    quote: 'Einstein explained the photoelectric effect in 1905',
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
  assert.equal(docOf(wikiId)?.contentVersion, '123')
  const [wiki] = await loadSources(['Momentum'])
  assert.deepEqual(sourceWindow(wikiId, []), wiki)
  assert.equal(sourceWindow('missing', []), null)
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
