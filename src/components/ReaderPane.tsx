import {
  CircleDotIcon,
  ExternalLinkIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/api'
import type { Article, Domain, GraphNode } from '@/api'
import { VERDICTS } from '@/components/Judgment'
import { AddedToast } from '@/components/AddToGraph'
import type { AddedConcept } from '@/components/AddToGraph'
import { QuickNoteComposer, WhisperPill } from '@/components/QuickNoteComposer'
import type { QuickNoteTarget } from '@/components/QuickNoteComposer'
import { TitleSearch } from '@/components/TitleSearch'
import { saveQuickNote } from '@/components/node-panel/useNodeEntries'
import { Button } from '@/components/ui/button'
import { cleanArticle } from '@/lib/cleanArticle'
import {
  clearDraft,
  loadArticleScroll,
  loadDraft,
  saveArticleScroll,
  saveDraft,
  saveLastArticle,
  subscribePageHide,
} from '@/lib/persistence'
import type { HistoryMode, NavKind } from '@/lib/router'
import { cn } from '@/lib/utils'
import { formatMath, normalize } from '../../shared/articleText'
import { errorMessage } from '../../shared/errorMessage'

const QUICK_NOTE_DRAFT_KEY = 'quickNote'

export interface ReaderScrollTarget {
  nonce: number
  title: string
  fragment?: string
  highlight?: { quote: string; paragraphId?: string }
}

export interface MobileReaderConfig {
  active: boolean
  composerOpen: boolean
  onComposerOpenChange: (open: boolean) => void
  selectedNode: GraphNode | null
  onSelectDomain: (id: string | null) => void
  onNotesChanged: () => void
  onViewNodePanel: (nodeId: string) => void
  onCreateNodeForNote: (articleTitle: string) => Promise<GraphNode | null>
  graphError: string | null
}

interface Props {
  articleTitle: string | null
  navKind: NavKind
  scrollTarget: ReaderScrollTarget | null
  nodes: Array<GraphNode>
  onAddArticleNode: (title: string) => Promise<GraphNode | null>
  activeDomainId: string | null
  domains: Array<Domain>
  onMoveToDomain: (nodeId: string, from: string | null, to: string | null) => void
  onMakeDomain: (nodeId: string) => void
  onSelectNode: (id: string) => void
  onNavigateArticle: (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => void
  onCanonicalArticle: (title: string) => void
  phone: boolean
  mobile?: MobileReaderConfig
}

interface PendingScroll {
  title: string
  restoreTop: number
  fragment?: string
  highlight?: { quote: string; paragraphId?: string }
}

type LoadState =
  | { status: 'idle' }
  | { status: 'loaded'; requestedTitle: string; article: Article }
  | { status: 'error'; requestedTitle: string; error: string }

function matchesLoadState(title: string | null, state: LoadState): boolean {
  if (!title || state.status === 'idle') { return false }
  const needle = title.toLowerCase()
  if (state.requestedTitle.toLowerCase() === needle) { return true }
  return state.status === 'loaded' && state.article.title.toLowerCase() === needle
}

export function ReaderPane({
  articleTitle,
  navKind,
  scrollTarget,
  nodes,
  onAddArticleNode,
  activeDomainId,
  domains,
  onMoveToDomain,
  onMakeDomain,
  onSelectNode,
  onNavigateArticle,
  onCanonicalArticle,
  phone,
  mobile,
}: Props) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'idle' })
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const [pillTucked, setPillTucked] = useState(false)
  const [quickDraft, setQuickDraft] = useState(() => loadDraft(QUICK_NOTE_DRAFT_KEY))
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickError, setQuickError] = useState<string | null>(null)
  const [quickStatus, setQuickStatus] = useState<{ text: string; nodeId?: string } | null>(null)
  const [added, setAdded] = useState<AddedConcept | null>(null)
  const [adding, setAdding] = useState(false)

  const settled = matchesLoadState(articleTitle, loadState)
  const article = settled && loadState.status === 'loaded' ? loadState.article : null
  const error = settled && loadState.status === 'error' ? loadState.error : null
  const loadingTitle = articleTitle && !settled ? articleTitle : null
  const loading = loadingTitle !== null

  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const pendingScrollRef = useRef<PendingScroll | null>(null)
  const lastScrollTop = useRef(0)
  const lastKnownScrollRef = useRef<{ title: string; top: number } | null>(null)
  const scrollPauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const scrollSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const proseTapStart = useRef<{ x: number; y: number } | null>(null)
  const appliedTargetNonce = useRef<number>(-1)
  const fetchSeqRef = useRef(0)

  const articleRef = useRef(article)
  const loadStateRef = useRef(loadState)
  useLayoutEffect(() => {
    articleRef.current = article
    loadStateRef.current = loadState
  })

  const composerOpen = !!mobile?.composerOpen && !!article

  useEffect(() => {
    saveDraft(QUICK_NOTE_DRAFT_KEY, quickDraft)
  }, [quickDraft])

  const flushScroll = useCallback(() => {
    clearTimeout(scrollSaveTimer.current)
    const currentArticle = articleRef.current
    const scroller = scrollRef.current
    const snapshot =
      currentArticle && scroller
        ? { title: currentArticle.title, top: scroller.scrollTop }
        : lastKnownScrollRef.current
    if (!snapshot) { return }
    saveArticleScroll(snapshot.title, snapshot.top)
  }, [])

  function showQuickStatus(text: string, nodeId?: string) {
    clearTimeout(statusTimer.current)
    setQuickStatus({ text, nodeId })
    statusTimer.current = setTimeout(() => setQuickStatus(null), 3500)
  }

  useEffect(() => () => {
    clearTimeout(scrollPauseTimer.current)
    clearTimeout(scrollSaveTimer.current)
    clearTimeout(statusTimer.current)
  }, [])

  useEffect(() => subscribePageHide(flushScroll), [flushScroll])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) { return }
    const onScroll = () => {
      const top = scroller.scrollTop
      if (articleRef.current) {
        lastKnownScrollRef.current = { title: articleRef.current.title, top }
      }
      clearTimeout(scrollSaveTimer.current)
      scrollSaveTimer.current = setTimeout(flushScroll, 150)

      if (phone && mobile) {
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
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      clearTimeout(scrollPauseTimer.current)
      clearTimeout(scrollSaveTimer.current)
    }
  }, [phone, mobile, flushScroll])

  // Adds the article to the active domain at once; AddedToast names the domain and offers Change.
  // On the phone the new node is not selected, so the reader stays on screen.
  async function addArticleNow(title: string) {
    if (adding) { return }
    setAdding(true)
    try {
      const created = await (phone && mobile ? mobile.onCreateNodeForNote(title) : onAddArticleNode(title))
      if (created) {
        setQuickStatus(null)
        setAdded({ nodeId: created.id, term: created.term, domainId: activeDomainId })
      }
    } finally {
      setAdding(false)
    }
  }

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
        activeDomainId,
        onNotesChanged: mobile.onNotesChanged,
        onJudged: (judgment) => {
          showQuickStatus(`Checked · ${VERDICTS[judgment.verdict].label}`, nodeId)
        },
      })
      clearDraft(QUICK_NOTE_DRAFT_KEY)
      setQuickDraft('')
      mobile.onComposerOpenChange(false)
      showQuickStatus(createdNodeTerm ? `Added “${createdNodeTerm}” · Checking…` : 'Note saved · Checking…')
    } catch (error_) {
      setQuickError(errorMessage(error_))
    } finally {
      setQuickSaving(false)
    }
  }

  useEffect(() => {
    const freshTarget =
      scrollTarget &&
      scrollTarget.nonce !== appliedTargetNonce.current &&
      articleTitle &&
      scrollTarget.title.toLowerCase() === articleTitle.toLowerCase()
        ? scrollTarget
        : null

    if (!articleTitle) {
      flushScroll()
      fetchSeqRef.current++
      clearPassageHighlight()
      return
    }

    const currentLoad = loadStateRef.current
    if (currentLoad.status === 'loaded' && matchesLoadState(articleTitle, currentLoad)) {
      if (freshTarget) {
        appliedTargetNonce.current = freshTarget.nonce
        clearPassageHighlight()
        if (freshTarget.highlight && contentRef.current && showPassage(contentRef.current, freshTarget.highlight)) {
          return
        }
        if (freshTarget.fragment) {
          document.getElementById(freshTarget.fragment)?.scrollIntoView()
        }
      }
      return
    }

    flushScroll()
    const seq = ++fetchSeqRef.current
    const fragment = freshTarget?.fragment
    const highlight = freshTarget?.highlight
    if (freshTarget) { appliedTargetNonce.current = freshTarget.nonce }
    clearPassageHighlight()

    void (async () => {
      try {
        const a = await api.getArticle(articleTitle)
        if (fetchSeqRef.current !== seq) { return }
        saveLastArticle(a.title)
        if (a.title !== articleTitle) {
          onCanonicalArticle(a.title)
        }

        const restoreTop = navKind === 'pop' || navKind === 'init' ? loadArticleScroll(a.title) : 0
        pendingScrollRef.current = { title: a.title, restoreTop, fragment, highlight }
        lastKnownScrollRef.current = { title: a.title, top: restoreTop }
        setLoadState({ status: 'loaded', requestedTitle: articleTitle, article: a })
      } catch (error_) {
        if (fetchSeqRef.current !== seq) { return }
        setLoadState({ status: 'error', requestedTitle: articleTitle, error: errorMessage(error_) })
      }
    })()
  }, [articleTitle, navKind, scrollTarget, flushScroll, onCanonicalArticle])

  useLayoutEffect(() => {
    const pending = pendingScrollRef.current
    if (!pending || loadingTitle || !article || article.title !== pending.title) { return }
    pendingScrollRef.current = null
    if (pending.highlight && contentRef.current && showPassage(contentRef.current, pending.highlight)) { return }
    const target = pending.fragment ? document.getElementById(pending.fragment) : null
    if (target) { target.scrollIntoView() }
    else {
      scrollRef.current?.scrollTo(0, pending.restoreTop)
      lastScrollTop.current = pending.restoreTop
    }
  }, [loadingTitle, article])

  async function refresh() {
    if (!article) { return }
    const before = article.revision
    setRefreshing(true)
    setRefreshNote(null)
    try {
      const a = await api.getArticle(article.title, true)
      const top = scrollRef.current?.scrollTop ?? 0
      setLoadState({ status: 'loaded', requestedTitle: a.title, article: a })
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

  const [notedTitle, setNotedTitle] = useState(article?.title)
  if (notedTitle !== article?.title) {
    setNotedTitle(article?.title)
    setRefreshNote(null)
  }

  const html = useMemo(() => (article ? cleanArticle(article.html) : ''), [article])

  const articleNode = article
    ? (nodes.find((n) => n.articleTitle === article.title) ??
      nodes.find((n) => !n.articleTitle && n.term.trim().toLowerCase() === article.title.toLowerCase()))
    : undefined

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
        flushScroll()
        onNavigateArticle(title, { fragment })
      }
    } else if (href.startsWith('#')) {
      document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' })
    } else if (href) {
      window.open(href.startsWith('//') ? `https:${href}` : href, '_blank', 'noopener')
    }
  }

  return (
    <div className="flex h-full flex-col">
      {phone && mobile ? (
        <div className="flex h-12 shrink-0 items-center border-b bg-background px-2">
          <TitleSearch
            pill
            currentTitle={loadingTitle ?? article?.title ?? ''}
            loading={loading}
            onOpen={(t) => {
              if (!t.trim()) { return }
              flushScroll()
              onNavigateArticle(t.trim())
            }}
          />
        </div>
      ) : (
        <div className="flex items-center gap-1 border-b p-2">
          <TitleSearch
            currentTitle={loadingTitle ?? article?.title ?? ''}
            loading={loading}
            onOpen={(t) => {
              if (!t.trim()) { return }
              flushScroll()
              onNavigateArticle(t.trim())
            }}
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
                disabled={adding}
                onClick={() => void addArticleNow(article.title)}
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
                dangerouslySetInnerHTML={{ __html: html }}
              />
            </article>
          )}
        </div>

        {phone && mobile?.active && article && !loadingTitle && !composerOpen && (
          <WhisperPill
            tucked={pillTucked}
            hasDraft={quickDraft.trim().length > 0}
            inGraph={!!articleNode}
            onClick={() => {
              if (!articleNode && !quickDraft.trim()) {
                void addArticleNow(article.title)
                return
              }
              setQuickError(null)
              mobile.onComposerOpenChange(true)
            }}
          />
        )}

        {added && (phone ? mobile?.active && !composerOpen : true) && (
          <AddedToast
            added={added}
            domains={domains}
            onMove={(to) => {
              onMoveToDomain(added.nodeId, added.domainId, to)
              setAdded({ ...added, domainId: to })
            }}
            onMakeDomain={() => {
              onMakeDomain(added.nodeId)
              setAdded({ ...added, ownDomain: true })
            }}
            onView={() => {
              setAdded(null)
              if (phone && mobile) { mobile.onViewNodePanel(added.nodeId) } else { onSelectNode(added.nodeId) }
            }}
            onDone={() => setAdded(null)}
          />
        )}

        {phone && mobile?.active && quickStatus && !added && !composerOpen && (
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

    </div>
  )
}

function isElement(node: EventTarget | null): node is Element {
  return node !== null && 'nodeType' in node && node.nodeType === Node.ELEMENT_NODE
}

function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE
}

function formatSaved(iso: string): string {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? `today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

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
  para?.scrollIntoView({ block: 'center' })
  return !!para
}

function clearPassageHighlight() {
  if ('highlights' in CSS) { CSS.highlights.delete('lg-passage') }
}

function findText(scope: HTMLElement, wanted: string): Range | null {
  if (!wanted) { return null }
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
