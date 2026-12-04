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
import type { Article, Domain, GraphNode } from '@/api'
import { VERDICTS } from '@/components/Judgment'
import { MobileReaderMenu } from '@/components/MobileReaderMenu'
import { QuickNoteComposer, WhisperPill } from '@/components/QuickNoteComposer'
import type { QuickNoteTarget } from '@/components/QuickNoteComposer'
import { TitleSearch } from '@/components/TitleSearch'
import { saveQuickNote } from '@/components/node-panel/useNodeEntries'
import { Button } from '@/components/ui/button'
import { cleanArticle } from '@/lib/cleanArticle'
import { cn } from '@/lib/utils'
import { formatMath, normalize } from '../../shared/articleText'
import { errorMessage } from '../../shared/errorMessage'

const LAST_ARTICLE_KEY = 'lg:lastArticle'

export interface MobileReaderConfig {
  active: boolean
  composerOpen: boolean
  onComposerOpenChange: (open: boolean) => void
  selectedNode: GraphNode | null
  activeDomainId: string | null
  domains: Array<Domain>
  onSelectDomain: (id: string | null) => void
  onNotesChanged: () => void
  onViewNodePanel: (nodeId: string) => void
  onCreateNodeForNote: (articleTitle: string) => Promise<GraphNode | null>
  graphError: string | null
}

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
  // Phone-only unified Chrome bar, ⋮ menu, Whisper Pill and keyboard-docked quick note composer.
  mobile?: MobileReaderConfig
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

export function ReaderPane({ openRequest, nodes, onAddNode, onSelectNode, onArticleChange, phone, mobile }: Props) {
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
  // Mobile quick-note state: scroll-tucked Whisper Pill, persistent draft, and background save status.
  const [pillTucked, setPillTucked] = useState(false)
  const [quickDraft, setQuickDraft] = useState('')
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickError, setQuickError] = useState<string | null>(null)
  const [quickStatus, setQuickStatus] = useState<{ text: string; nodeId?: string } | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const lastScrollTop = useRef(0)
  const scrollPauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const proseTapStart = useRef<{ x: number; y: number } | null>(null)

  const composerOpen = !!mobile?.composerOpen && !!article

  function showQuickStatus(text: string, nodeId?: string) {
    clearTimeout(statusTimer.current)
    setQuickStatus({ text, nodeId })
    statusTimer.current = setTimeout(() => setQuickStatus(null), 3500)
  }

  useEffect(() => () => {
    clearTimeout(scrollPauseTimer.current)
    clearTimeout(statusTimer.current)
  }, [])

  // Passive scroll listener for mobile Whisper Pill tuck/bloom physics.
  useEffect(() => {
    if (!phone || !mobile) { return }
    const scroller = scrollRef.current
    if (!scroller) { return }
    const onScroll = () => {
      const top = scroller.scrollTop
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      const delta = top - lastScrollTop.current
      lastScrollTop.current = top
      clearTimeout(scrollPauseTimer.current)
      if (top < 24 || maxScroll - top < 32) {
        setPillTucked(false)
      } else if (delta > 8) {
        setPillTucked(true)
      } else if (delta < -8) {
        setPillTucked(false)
      }
      scrollPauseTimer.current = setTimeout(() => setPillTucked(false), 900)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      clearTimeout(scrollPauseTimer.current)
    }
  }, [phone, mobile])

  async function handleSaveQuickNote(target: QuickNoteTarget, text: string) {
    if (!mobile) { return }
    setQuickSaving(true)
    setQuickError(null)
    try {
      let nodeId: string
      let createdNodeTerm: string | null = null
      if (target.kind === 'create') {
        const created = await mobile.onCreateNodeForNote(target.articleTitle)
        if (!created) { throw new Error(`Could not add “${target.articleTitle}” to the graph.`) }
        nodeId = created.id
        createdNodeTerm = created.term
      } else {
        nodeId = target.node.id
      }
      await saveQuickNote({
        nodeId,
        text,
        activeDomainId: mobile.activeDomainId,
        onNotesChanged: mobile.onNotesChanged,
        onJudged: (judgment) => {
          showQuickStatus(`Checked · ${VERDICTS[judgment.verdict].label}`, nodeId)
        },
      })
      setQuickDraft('')
      mobile.onComposerOpenChange(false)
      showQuickStatus(createdNodeTerm ? `Added “${createdNodeTerm}” · Checking…` : 'Note saved · Checking…')
    } catch (error_) {
      setQuickError(errorMessage(error_))
    } finally {
      setQuickSaving(false)
    }
  }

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
      {phone && mobile ? (
        <div className="flex h-12 shrink-0 items-center gap-1 border-b bg-background pr-1 pl-2">
          <TitleSearch
            pill
            currentTitle={loadingTitle ?? article?.title ?? ''}
            loading={loading}
            onOpen={(t) => void load(t, { kind: 'push' })}
          />
          {article &&
            (articleNode ? (
              <button
                type="button"
                onClick={() => onSelectNode(articleNode.id)}
                title="Select this node"
                className="inline-flex h-11 shrink-0 items-center px-0.5"
              >
                <span className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium text-foreground">
                  <span className="size-1.5 rounded-full bg-blue-500" aria-hidden />
                  In graph
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onAddNode(article.title, true, article.title)}
                title={`Add "${article.title}" as a node`}
                className="inline-flex h-11 shrink-0 items-center px-0.5"
              >
                <span className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-2.5 text-xs font-medium text-primary-foreground">
                  <PlusIcon className="size-3.5" />
                  Node
                </span>
              </button>
            ))}
          <MobileReaderMenu
            article={article}
            canBack={index > 0}
            canForward={index < history.length - 1}
            loading={loading}
            onBack={() => go(-1)}
            onForward={() => go(1)}
            domains={mobile.domains}
            activeDomainId={mobile.activeDomainId}
            nodeCount={nodes.length}
            onSelectDomain={mobile.onSelectDomain}
          />
        </div>
      ) : (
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
            onOpen={(t) => void load(t, { kind: 'push' })}
          />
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
      )}
      {phone && mobile?.graphError && (
        <p className="border-b bg-destructive/10 px-3 py-1 text-xs text-destructive">{mobile.graphError}</p>
      )}
      {loading && <div className="h-0.5 animate-pulse bg-primary/40" />}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          className="relative flex-1 overflow-y-auto"
          onMouseDown={() => setSelection(null)}
          onPointerDown={(e) => {
            if (!composerOpen) { return }
            if (isElement(e.target) && e.target.closest('a, button')) { return }
            proseTapStart.current = { x: e.clientX, y: e.clientY }
          }}
          onPointerUp={(e) => {
            if (!composerOpen || !proseTapStart.current) { return }
            const dist = Math.hypot(e.clientX - proseTapStart.current.x, e.clientY - proseTapStart.current.y)
            proseTapStart.current = null
            if (dist < 8 && !window.getSelection()?.toString().trim()) {
              mobile?.onComposerOpenChange(false)
            }
          }}
          onPointerCancel={() => {
            proseTapStart.current = null
          }}
        >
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
            <article className={cn('reader-article prose prose-neutral mx-auto max-w-[72ch] px-6 py-4 dark:prose-invert', phone && 'pb-16')}>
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

        {phone && mobile?.active && article && !loadingTitle && !composerOpen && !selection && (
          <WhisperPill
            tucked={pillTucked}
            hasDraft={quickDraft.trim().length > 0}
            inGraph={!!articleNode}
            onClick={() => {
              setQuickError(null)
              mobile.onComposerOpenChange(true)
            }}
          />
        )}

        {phone && mobile?.active && quickStatus && !composerOpen && (
          <div
            role="status"
            aria-live="polite"
            className="absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-6.5rem)] items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
          >
            <span className="truncate">{quickStatus.text}</span>
            {quickStatus.nodeId && (
              <button
                type="button"
                className="shrink-0 font-semibold text-blue-600 dark:text-blue-400"
                onClick={() => {
                  const id = quickStatus.nodeId
                  setQuickStatus(null)
                  if (id) { mobile.onViewNodePanel(id) }
                }}
              >
                View
              </button>
            )}
          </div>
        )}
      </div>

      {phone && mobile && composerOpen && article && (
        <QuickNoteComposer
          articleTitle={article.title}
          articleNode={articleNode}
          selectedNode={mobile.selectedNode}
          draft={quickDraft}
          onDraftChange={setQuickDraft}
          saving={quickSaving}
          error={quickError}
          onDismiss={() => mobile.onComposerOpenChange(false)}
          onSave={handleSaveQuickNote}
        />
      )}

      {phone && selection && article && !composerOpen && (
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
