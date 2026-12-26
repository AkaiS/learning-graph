import type { Source as BoundSource } from '../shared/types.ts'
import { errorMessage } from '../shared/errorMessage.ts'
import { promptChars } from './articleText.ts'
import { boundSources } from './conceptSources.ts'
import { loadSources } from './judge.ts'
import type { Source } from './judge.ts'
import type { edges, JudgedSource, nodes } from './schema.ts'
import { ensureWebSourceIndexed, ensureWikipediaIndexed, INLINE_BUDGET_CHARS, sectionWindow } from './sourceIndex.ts'
import { nodeArticle } from './sources.ts'
import { normalizeTitle } from './wikipedia.ts'

type EdgeRow = typeof edges.$inferSelect
type NodeRow = typeof nodes.$inferSelect

/** What a Synthesis is checked against. */
export interface SynthesisSources {
  /** In prompt order: each Concept Node's primary article, the evidence article, then the other Bound Sources. */
  sources: Array<Source>
  /** `source_docs.id` of every other Bound Source that went in as a window, for the source tools. */
  windowedDocs: Array<string>
  /** Sources that belong to the check but could not be read. */
  unchecked: Array<JudgedSource>
}

interface OtherSource {
  docId: string
  whole: Source
  chars: number
}

function uncheckedSource(title: string, reason: string, webSourceId?: string): JudgedSource {
  const out: JudgedSource = { title, revision: null, unchecked: reason }
  if (webSourceId) { out.webSourceId = webSourceId }
  return out
}

/**
 * The Sources of both Concept Nodes and the edge's evidence article, each once. The primary articles and the
 * evidence article load as they always have, so an edge with nothing else bound gets the same prompt as before.
 * The other Bound Sources share one INLINE_BUDGET_CHARS, however many there are.
 */
export async function synthesisSources(edge: EdgeRow, source: NodeRow, target: NodeRow): Promise<SynthesisSources> {
  const queries = [edge.description ?? '', `${source.term} ${target.term}`]
  // Before boundSources, because this can bind the article it finds.
  const titles = [await nodeArticle(source), await nodeArticle(target), edge.evidenceArticle].filter((t): t is string => !!t)

  const articles = new Map<string, Source>()
  const unchecked = new Map<string, JudgedSource>()
  for (const title of titles) {
    const [article] = await loadSources([title], queries)
    if (article) { articles.set(normalizeTitle(article.title), article) }
    else { unchecked.set(normalizeTitle(title), uncheckedSource(title, 'Wikipedia has no such article')) }
  }

  const bound = new Map([...boundSources(source.id), ...boundSources(target.id)].map((s) => [s.id, s]))
  const others: Array<OtherSource> = []
  for (const s of bound.values()) {
    if (s.kind === 'wikipedia') {
      const title = normalizeTitle(s.wikipediaTitle)
      if (articles.has(title) || unchecked.has(title)) { continue }
    }
    try {
      others.push(await otherSource(s, queries))
    } catch (error) {
      unchecked.set(s.id, uncheckedSource(s.title, errorMessage(error), s.kind === 'wikipedia' ? undefined : s.webSourceId))
    }
  }

  const shared = shareBudget(others, queries)
  return { sources: [...articles.values(), ...shared.sources], windowedDocs: shared.windowedDocs, unchecked: [...unchecked.values()] }
}

async function otherSource(source: BoundSource, queries: Array<string>): Promise<OtherSource> {
  const docId = source.kind === 'wikipedia' ? await ensureWikipediaIndexed(source.wikipediaTitle) : ensureWebSourceIndexed(source.webSourceId)
  const whole = docId === null ? null : windowOf(docId, queries, Number.POSITIVE_INFINITY)
  if (docId === null || whole === null) { throw new Error('The saved copy is missing') }
  const chars = whole.paragraphs.reduce((sum, p) => sum + promptChars(p), 0)
  if (chars === 0) { throw new Error('The saved copy has no text') }
  return { docId, whole, chars }
}

/** The best `budget` characters of a document for `queries`, or all of it when it fits. */
const windowOf = (docId: string, queries: Array<string>, budget: number) =>
  sectionWindow(docId, { queries, sectionBudgetChars: budget, chapterSupplementChars: 0 })

/** Shortest first, each Source takes up to an equal share of what is left. What a short one does not use goes to the longer ones. */
function shareBudget(others: Array<OtherSource>, queries: Array<string>): Pick<SynthesisSources, 'sources' | 'windowedDocs'> {
  let left = INLINE_BUDGET_CHARS
  const byDoc = new Map<string, Source>()
  const windowedDocs: Array<string> = []
  for (const [i, { docId, whole, chars }] of others.toSorted((a, b) => a.chars - b.chars).entries()) {
    const share = Math.floor(left / (others.length - i))
    const window = chars <= share ? null : windowOf(docId, queries, share)
    if (window) { windowedDocs.push(docId) }
    byDoc.set(docId, window ?? { ...whole, window: 'whole' })
    left -= Math.min(chars, share)
  }
  return { sources: others.flatMap(({ docId }) => byDoc.get(docId) ?? []), windowedDocs }
}
