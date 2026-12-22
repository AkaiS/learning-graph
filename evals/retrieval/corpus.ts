// The R1 corpus: hand-written textbook chapters from dataset.json, each followed by a Problems
// section generated from its templates, so every document passes 60,000 chars. J1 reuses it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { ParsedBlock, ParsedSection, ParsedSource } from '../../server/sourceIndex.ts'

const Block = z.object({ id: z.string(), text: z.string() })
const Section = z.object({ key: z.string(), title: z.string(), blocks: z.array(Block) })
const Chapter = z.object({ key: z.string(), title: z.string(), intro: z.string(), sections: z.array(Section), problems: z.array(z.string()) })
const Document = z.object({ id: z.string(), title: z.string(), chapters: z.array(Chapter) })

export const Stratum = z.enum(['lexical', 'paraphrase', 'symbolic'])
export const Split = z.enum(['dev', 'holdout'])

const Dataset = z.object({
  version: z.string(),
  problemsPerChapter: z.number().int().positive(),
  seed: z.number().int(),
  documents: z.array(Document),
  cases: z.array(
    z.object({
      id: z.string(),
      split: Split,
      stratum: Stratum,
      doc: z.string(),
      query: z.string(),
      gold: z.array(z.string()).min(1),
      /** A query a porter-stemmed token index cannot match whole: a word prefix or a formula string. */
      form: z.enum(['partial-word', 'formula']).optional(),
    }),
  ),
})

export type RetrievalDataset = z.infer<typeof Dataset>
export type RetrievalCase = RetrievalDataset['cases'][number]

export interface CorpusSection {
  key: string
  title: string
  parentKey: string | null
  blocks: Array<{ id: string; text: string }>
}

/** A document with its Problems sections generated, in reading order. */
export interface CorpusDoc {
  id: string
  title: string
  sections: Array<CorpusSection>
}

export function loadDataset(path = join(import.meta.dirname, 'dataset.json')): RetrievalDataset {
  return Dataset.parse(JSON.parse(readFileSync(path, 'utf8')))
}

/** mulberry32: a small seeded generator, so the Problems sections are the same on every run. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d_2b_79_f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Fills `{n}` with the problem number and `{i:lo-hi}` / `{x:lo-hi}` with an integer or a decimal in range. */
function fill(template: string, number: string, next: () => number): string {
  return template.replaceAll(/\{(?:n|([ix]):([\d.]+)-([\d.]+))\}/gu, (_, kind?: string, lo?: string, hi?: string) => {
    if (!kind || !lo || !hi) { return number }
    const value = Number(lo) + next() * (Number(hi) - Number(lo))
    const decimals = kind === 'x' ? (lo.split('.')[1]?.length ?? 1) : 0
    return value.toFixed(decimals)
  })
}

export function corpus(dataset: RetrievalDataset): Array<CorpusDoc> {
  return dataset.documents.map((doc, d) => {
    const next = random(dataset.seed + d)
    const sections: Array<CorpusSection> = []
    for (const chapter of doc.chapters) {
      const number = chapter.title.split(' ')[0]
      sections.push({ key: chapter.key, title: chapter.title, parentKey: null, blocks: [{ id: `${chapter.key}-intro`, text: chapter.intro }] })
      for (const s of chapter.sections) { sections.push({ ...s, parentKey: chapter.key }) }
      sections.push({
        key: `${chapter.key}-P`,
        title: `${number}.${chapter.sections.length + 1} Problems`,
        parentKey: chapter.key,
        blocks: Array.from({ length: dataset.problemsPerChapter }, (_, i) => ({
          id: `${chapter.key}-p${i + 1}`,
          text: fill(chapter.problems[i % chapter.problems.length], `${number}.${i + 1}`, next),
        })),
      })
    }
    return { id: doc.id, title: doc.title, sections }
  })
}

/** The document as the block index's input. Problems sections stay `body`, as they do in an HTML page. */
export function parsedSource(doc: CorpusDoc, overrides: Pick<ParsedSource, 'kind' | 'refKey' | 'webSourceId'>): ParsedSource {
  const sections: Array<ParsedSection> = doc.sections.map((s) => ({ key: s.key, parentKey: s.parentKey, title: s.title }))
  const blocks: Array<ParsedBlock> = doc.sections.flatMap((s) => s.blocks.map((b) => ({ id: b.id, sectionKey: s.key, type: 'paragraph' as const, text: b.text })))
  return { ...overrides, title: doc.title, contentVersion: 'r1', pageCount: null, sections, blocks }
}

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const paragraphs = (s: CorpusSection) => s.blocks.map((b) => `<p id="${b.id}">${escapeHtml(b.text)}</p>`).join('')

/** The document as Wikipedia-style HTML: one `<section>` per chapter, nested ones per subsection. */
export function documentHtml(doc: CorpusDoc): string {
  return doc.sections
    .filter((s) => s.parentKey === null)
    .map((chapter) => {
      const children = doc.sections.filter((s) => s.parentKey === chapter.key)
      return `<section><h2>${escapeHtml(chapter.title)}</h2>${paragraphs(chapter)}${children
        .map((s) => `<section><h3>${escapeHtml(s.title)}</h3>${paragraphs(s)}</section>`)
        .join('')}</section>`
    })
    .join('')
}

export const charsOf = (doc: CorpusDoc) => doc.sections.reduce((n, s) => n + s.blocks.reduce((m, b) => m + b.text.length, 0), 0)

/** Characters before the block starts, in reading order: where head truncation would cut it. */
export function offsetOf(doc: CorpusDoc, blockId: string): number {
  let at = 0
  for (const s of doc.sections) {
    for (const b of s.blocks) {
      if (b.id === blockId) { return at }
      at += b.text.length
    }
  }
  throw new Error(`No block ${blockId} in ${doc.id}`)
}
