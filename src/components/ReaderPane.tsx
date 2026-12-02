import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CircleDotIcon,
  ExternalLinkIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/api'
import type { Article, GraphNode } from '@/api'
import { TitleSearch } from '@/components/TitleSearch'
import { Button } from '@/components/ui/button'
import { cleanArticle } from '@/lib/cleanArticle'
import { formatMath, normalize } from '../../shared/articleText'
import { errorMessage } from '../../shared/errorMessage'

const LAST_ARTICLE_KEY = 'lg:lastArticle'

interface Props {
  // Bumped by the parent to load an article (e.g. "open source" on an explanation),
  // optionally scrolling to and highlighting a quoted passage in it.
  openRequest: { title: string; nonce: number; highlight?: { quote: string; paragraphId?: string } } | null
  nodes: Array<GraphNode>
  onAddNode: (term: string, select: boolean, articleTitle?: string | null) => void
  onSelectNode: (id: string) => void
  onArticleChange: (title: string | null) => void
  // Phone layout: a text selection fills a bar docked under the article (Android's
  // selection menu covers anything placed next to the selection).
  phone: boolean
}

interface HistoryEntry {
  title: string
  scrollTop: number
}

type Navigation =
  | { kind: 'push'; fragment?: string; highlight?: { quote: string; paragraphId?: string } }
  | { kind: 'replace' }
  | { kind: 'jump'; index: number }

interface SelectionState {
  text: string
  top: number
  left: number
}

export function ReaderPane({ openRequest, nodes, onAddNode, onSelectNode, onArticleChange, phone }: Props) {
  const [article, setArticle] = useState<Article | null>(null)
  const [history, setHistory] = useState<Array<HistoryEntry>>([])
  const [index, setIndex] = useState(-1)
  const [error, setError] = useState<string | null>(null)
  // The title load() is fetching, shown in the search box and the article area until it arrives.
  const [loadingTitle, setLoadingTitle] = useState<string | null>(null)
  const loading = loadingTitle !== null
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  async function load(title: string, nav: Navigation) {
    if (!title.trim()) { return }
    // Remember where we were in the current article before leaving it.
    const scrollTop = scrollRef.current?.scrollTop ?? 0
    setLoadingTitle(title)
    setError(null)
    setSelection(null)
    clearPassageHighlight()
    try {
      const a = await api.getArticle(title)
      setArticle(a)
      const entries = history.map((h, i) => (i === index ? { ...h, scrollTop } : h))
      let restoreTop = 0
      if (nav.kind === 'push') {
        const next = [...entries.slice(0, index + 1), { title: a.title, scrollTop: 0 }]
        setHistory(next)
        setIndex(next.length - 1)
      } else if (nav.kind === 'replace') {
        setHistory([{ title: a.title, scrollTop: 0 }])
        setIndex(0)
      } else {
        restoreTop = entries[nav.index]?.scrollTop ?? 0
        setHistory(entries)
        setIndex(nav.index)
      }
      try {
        localStorage.setItem(LAST_ARTICLE_KEY, a.title)
      } catch {
        /* storage unavailable */
      }
      const fragment = nav.kind === 'push' ? nav.fragment : undefined
      const highlight = nav.kind === 'push' ? nav.highlight : undefined
      requestAnimationFrame(() => {
        const target = fragment ? document.getElementById(fragment) : null
        if (highlight && contentRef.current && showPassage(contentRef.current, highlight)) { return }
        if (target) { target.scrollIntoView() }
        else { scrollRef.current?.scrollTo(0, restoreTop) }
      })
    } catch (error_) {
      setError(errorMessage(error_))
    } finally {
      setLoadingTitle(null)
    }
  }

  // Replace the cached copy with the current revision from Wikipedia, keeping the scroll position.
  async function refresh() {
    if (!article) { return }
    const before = article.revision
    setRefreshing(true)
    setRefreshNote(null)
    try {
      const a = await api.getArticle(article.title, true)
      const top = scrollRef.current?.scrollTop ?? 0
      setArticle(a)
      requestAnimationFrame(() => scrollRef.current?.scrollTo(0, top))
      setRefreshNote(
        a.revision !== null && a.revision === before ? 'Already the latest revision' : 'Updated to the latest revision',
      )
    } catch (error_) {
      setRefreshNote(`Refresh failed: ${errorMessage(error_)}`)
    } finally {
      setRefreshing(false)
    }
  }

  // A different article clears the refresh note (adjusting state during render).
  const [notedTitle, setNotedTitle] = useState(article?.title)
  if (notedTitle !== article?.title) {
    setNotedTitle(article?.title)
    setRefreshNote(null)
  }

  function go(delta: number) {
    const target = index + delta
    if (history[target]) { void load(history[target].title, { kind: 'jump', index: target }) }
  }

  useEffect(() => {
    let last: string | null = null
    try {
      last = localStorage.getItem(LAST_ARTICLE_KEY)
    } catch {
      /* storage unavailable */
    }
    // oxlint-disable-next-line react/set-state-in-effect -- restores the last article once on mount; load() is the same async loader every navigation uses
    if (last) { void load(last, { kind: 'replace' }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!openRequest) { return }
    const { title, highlight } = openRequest
    // Already showing this article: just move to the passage.
    if (highlight && article && article.title.toLowerCase() === title.toLowerCase() && contentRef.current) {
      clearPassageHighlight()
      if (showPassage(contentRef.current, highlight)) { return }
    }
    void load(title, { kind: 'push', highlight })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest])

  // Phone: there is no mouseup after a long-press selection, so follow the selection itself.
  useEffect(() => {
    if (!phone) { return }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onChange = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const sel = window.getSelection()
        const text = sel?.toString().trim() ?? ''
        const inArticle =
          !!sel && sel.rangeCount > 0 && !!contentRef.current?.contains(sel.getRangeAt(0).commonAncestorContainer)
        setSelection(text && inArticle ? { text, top: 0, left: 0 } : null)
      }, 200)
    }
    document.addEventListener('selectionchange', onChange)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [phone])

  function addSelection() {
    if (!selection) { return }
    onAddNode(selection.text, false)
    clearSelection()
  }

  useEffect(() => onArticleChange(article?.title ?? null), [article?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  const html = useMemo(() => (article ? cleanArticle(article.html) : ''), [article])

  // A node linked to the open article, or named like it, if the graph has one.
  const articleNode = article
    ? (nodes.find((n) => n.articleTitle === article.title) ??
      nodes.find((n) => !n.articleTitle && n.term.trim().toLowerCase() === article.title.toLowerCase()))
    : undefined

  // Wikipedia links are relative ("./Ohm's_law#History"). Load them in the reader.
  function handleClick(e: React.MouseEvent) {
    const link = isElement(e.target) ? e.target.closest('a') : null
    if (!link) { return }
    const href = link.getAttribute('href') ?? ''
    e.preventDefault()
    if (href.startsWith('./')) {
      const [path, fragment] = href.slice(2).split('#')
      const title = decodeURIComponent(path).replaceAll('_', ' ')
      if (article && title === article.title) {
        if (fragment) { document.getElementById(fragment)?.scrollIntoView({ behavior: 'smooth' }) }
      } else {
        void load(title, { kind: 'push', fragment })
      }
    } else if (href.startsWith('#')) {
      document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' })
    } else if (href) {
      window.open(href.startsWith('//') ? `https:${href}` : href, '_blank', 'noopener')
    }
  }

  function handleMouseUp() {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.rangeCount === 0 || !contentRef.current || !scrollRef.current) {
      setSelection(null)
      return
    }
    const range = sel.getRangeAt(0)
    if (!contentRef.current.contains(range.commonAncestorContainer)) { return }
    const rect = range.getBoundingClientRect()
    const box = scrollRef.current.getBoundingClientRect()
    setSelection({
      text,
      // Above the selection, or below it when there is no room above.
      top:
        rect.top - box.top < 48
          ? rect.bottom - box.top + scrollRef.current.scrollTop + 4
          : rect.top - box.top + scrollRef.current.scrollTop - 44,
      left: Math.max(8, rect.left - box.left),
    })
  }

  function clearSelection() {
    window.getSelection()?.removeAllRanges()
    setSelection(null)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b p-2">
        <Button variant="ghost" size="icon" disabled={index <= 0 || loading} onClick={() => go(-1)} title="Back">
          <ArrowLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={index >= history.length - 1 || loading}
          onClick={() => go(1)}
          title="Forward"
        >
          <ArrowRightIcon />
        </Button>
        <TitleSearch
          currentTitle={loadingTitle ?? article?.title ?? ''}
          loading={loading}
          onOpen={(t) => void load(t, { kind: 'push' })} />
        {article &&
          (articleNode ? (
            <Button variant="outline" size="sm" onClick={() => onSelectNode(articleNode.id)} title="Select this node">
              <CircleDotIcon /> In graph
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onAddNode(article.title, true, article.title)}
              title={`Add "${article.title}" as a node`}
            >
              <PlusIcon /> Node
            </Button>
          ))}
        {article && (
          <Button variant="ghost" size="icon" asChild title="Open on Wikipedia">
            <a href={article.canonicalUrl} target="_blank" rel="noopener">
              <ExternalLinkIcon />
            </a>
          </Button>
        )}
      </div>
      {loading && <div className="h-0.5 animate-pulse bg-primary/40" />}

      <div ref={scrollRef} className="relative flex-1 overflow-y-auto" onMouseDown={() => setSelection(null)}>
        {error && <p className="p-4 text-sm text-destructive">{error}</p>}
        {!article && !error && !loadingTitle && (
          <p className="p-4 text-sm text-muted-foreground">Search for a Wikipedia article to start reading.</p>
        )}
        {loadingTitle && (
          <div className="mx-auto max-w-[72ch] px-6 py-4" role="status" aria-live="polite">
            <h1 className="mb-1 text-3xl font-semibold text-muted-foreground">{loadingTitle}</h1>
            <div className="mb-6 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2Icon className="size-3 animate-spin" /> Loading article…
            </div>
            <div className="space-y-3">
              {[100, 95, 98, 80, 92, 60].map((w, i) => (
                <div key={i} className="h-3 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
              ))}
            </div>
          </div>
        )}
        {article && !loadingTitle && (
          <article className="reader-article prose prose-neutral mx-auto max-w-[72ch] px-6 py-4 dark:prose-invert">
            <h1 className="mb-1">{article.title}</h1>
            <div className="not-prose mb-6 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                title={`Fetched from Wikipedia ${new Date(article.fetchedAt).toLocaleString()}${
                  article.revision ? `, revision ${article.revision}` : ''
                }. The reader shows this saved copy until you refresh it.`}
              >
                Saved copy · {formatSaved(article.fetchedAt)}
              </span>
              <button
                type="button"
                className="flex items-center gap-1 rounded px-1 hover:bg-muted hover:text-foreground disabled:opacity-50"
                onClick={() => void refresh()}
                disabled={refreshing}
                title="Fetch the current version from Wikipedia"
              >
                <RefreshCwIcon className={refreshing ? 'size-3 animate-spin' : 'size-3'} />
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
              {refreshNote && <span>· {refreshNote}</span>}
            </div>
            <div
              ref={contentRef}
              onClick={handleClick}
              onMouseUp={phone ? undefined : handleMouseUp}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </article>
        )}

        {!phone && selection && article && (
          <div
            className="absolute z-10 flex gap-1 rounded-md border bg-popover p-1 shadow-md"
            style={{ top: selection.top, left: selection.left }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <Button
              size="sm"
              variant="ghost"
              disabled={selection.text.length > 80}
              title={selection.text.length > 80 ? 'Select a shorter phrase to add it as a node' : undefined}
              onClick={addSelection}
            >
              <PlusIcon /> Add as node
            </Button>
          </div>
        )}
      </div>
      {phone && selection && article && (
        <div className="flex items-center gap-2 border-t bg-background px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-sm">“{selection.text}”</span>
          <Button
            size="sm"
            disabled={selection.text.length > 80}
            // pointerdown, not click: the tap would clear the selection first.
            onPointerDown={(e) => {
              e.preventDefault()
              addSelection()
            }}
          >
            <PlusIcon /> Add as node
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Clear selection" onClick={clearSelection}>
            <XIcon />
          </Button>
        </div>
      )}
    </div>
  )
}

// nodeType checks narrow like instanceof but without it (no-instanceof).
function isElement(node: EventTarget | null): node is Element {
  return node !== null && 'nodeType' in node && node.nodeType === Node.ELEMENT_NODE
}

function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE
}

// "today 3:36 PM", or "Nov 13, 2026" for older copies.
function formatSaved(iso: string): string {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? `today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

// Scroll to a quoted passage and highlight it with the CSS Custom Highlight API.
// Searches the given paragraph first, then the whole article. Citation markers
// ("[1]") are skipped and whitespace is collapsed on both sides, matching how
// the server extracted the quote. Returns false when the quote is not found.
function showPassage(root: HTMLElement, { quote, paragraphId }: { quote: string; paragraphId?: string }): boolean {
  const scopes: Array<HTMLElement> = []
  const para = paragraphId ? root.querySelector<HTMLElement>(`[id="${CSS.escape(paragraphId)}"]`) : null
  if (para) { scopes.push(para) }
  scopes.push(root)
  const wanted = normalize(quote)
  for (const scope of scopes) {
    const range = findText(scope, wanted)
    if (!range) { continue }
    if ('highlights' in CSS) { CSS.highlights.set('lg-passage', new Highlight(range)) }
    const el = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement
    el?.scrollIntoView({ block: 'center' })
    return true
  }
  // Quote not found (e.g. the article changed after a refresh). Still show the paragraph.
  para?.scrollIntoView({ block: 'center' })
  return !!para
}

function clearPassageHighlight() {
  if ('highlights' in CSS) { CSS.highlights.delete('lg-passage') }
}

// Finds a quote in the rendered article. The text is built the way the server
// builds paragraph text (server/articleText.ts, elementText): citation markers
// dropped, whitespace collapsed, and each KaTeX formula read as its LaTeX in
// \( ... \) or \[ ... \], so judge quotes that include math still match.
function findText(scope: HTMLElement, wanted: string): Range | null {
  if (!wanted) { return null }
  // Each character maps back to a text node offset, or to a whole formula element.
  let text = ''
  const map: Array<{ node: Text; offset: number } | { element: Element }> = []
  const push = (ch: string, at: (typeof map)[number]) => {
    const space = /\s/.test(ch)
    if (space && (text.length === 0 || text.endsWith(' '))) { return }
    text += space ? ' ' : ch
    map.push(at)
  }
  const visit = (node: Node) => {
    if (isText(node)) {
      for (let i = 0; i < node.data.length; i++) { push(node.data[i], { node, offset: i }) }
      return
    }
    if (!isElement(node) || node.matches('sup.reference, .mw-ref')) { return }
    if (node.matches('.lg-math')) {
      // data-latex and data-display, as dataset.latex and dataset.display read them.
      const latex = node.getAttribute('data-latex') ?? ''
      const token = formatMath(latex, Boolean(node.getAttribute('data-display')))
      for (const ch of token) { push(ch, { element: node }) }
      return
    }
    node.childNodes.forEach(visit)
  }
  visit(scope)

  const start = text.indexOf(wanted)
  if (start < 0) { return null }
  const first = map[start]
  const last = map[start + wanted.length - 1]
  const range = document.createRange()
  if ('element' in first) { range.setStartBefore(first.element) }
  else { range.setStart(first.node, first.offset) }
  if ('element' in last) { range.setEndAfter(last.element) }
  else { range.setEnd(last.node, last.offset + 1) }
  return range
}
