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
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import {
  clearDraft,
  loadArticleScroll,
  loadDraft,
  loadReaderHistory,
  saveArticleScroll,
  saveDraft,
  saveLastArticle,
  saveReaderHistory,
  subscribePageHide,
} from '@/lib/persistence'
import type { ReaderHistoryEntry, ReaderHistoryState } from '@/lib/persistence'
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
  activeDomainId: string | null
  domains: Array<Domain>
  onSelectDomain: (id: string | null) => void
  onNotesChanged: () => void
  onViewNodePanel: (nodeId: string) => void
  onCreateNodeForNote: (articleTitle: string) => Promise<GraphNode | null>
  graphError: string | null
}

interface Props {
  articleTitle: string | null
  navId: number
  navKind: NavKind
  navSeq: number
  scrollTarget: ReaderScrollTarget | null
  nodes: Array<GraphNode>
  onAddNode: (term: string, select: boolean, articleTitle?: string | null) => void
  onSelectNode: (id: string) => void
  onNavigateArticle: (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => void
  onCanonicalArticle: (title: string) => void
  onStepBrowserHistory: (delta: number) => void
  // Phone layout: a text selection fills a bar docked under the article (Android's
  // selection menu covers anything placed next to the selection).
  phone: boolean
  // Phone-only unified Chrome bar, ⋮ menu, Whisper Pill and keyboard-docked quick note composer.
  mobile?: MobileReaderConfig
}

interface SelectionState {
  text: string
  top: number
  left: number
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
  navId,
  navKind,
  navSeq,
  scrollTarget,
  nodes,
  onAddNode,
  onSelectNode,
  onNavigateArticle,
  onCanonicalArticle,
  onStepBrowserHistory,
  phone,
  mobile,
}: Props) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'idle' })
  const [historyState, setHistoryState] = useState<ReaderHistoryState>(() => loadReaderHistory())
  const [rawSelection, setRawSelection] = useState<{ title: string; state: SelectionState } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  // Mobile quick-note state: scroll-tucked Whisper Pill, persistent draft, and background save status.
  const [pillTucked, setPillTucked] = useState(false)
  const [quickDraft, setQuickDraft] = useState(() => loadDraft(QUICK_NOTE_DRAFT_KEY))
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickError, setQuickError] = useState<string | null>(null)
  const [quickStatus, setQuickStatus] = useState<{ text: string; nodeId?: string } | null>(null)

  const settled = matchesLoadState(articleTitle, loadState)
  const article = settled && loadState.status === 'loaded' ? loadState.article : null
  const error = settled && loadState.status === 'error' ? loadState.error : null
  const loadingTitle = articleTitle && !settled ? articleTitle : null
  const loading = loadingTitle !== null
  const selection = rawSelection && article && rawSelection.title === article.title ? rawSelection.state : null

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
  const jumpTargetRef = useRef<{ index: number } | null>(null)
  const fetchSeqRef = useRef(0)

  const historyRef = useRef(historyState)
  const articleRef = useRef(article)
  const loadStateRef = useRef(loadState)
  const phoneRef = useRef(phone)
  useLayoutEffect(() => {
    historyRef.current = historyState
    articleRef.current = article
    loadStateRef.current = loadState
    phoneRef.current = phone
  })

  const { entries: history, index } = historyState
  const composerOpen = !!mobile?.composerOpen && !!article

  useEffect(() => {
    saveDraft(QUICK_NOTE_DRAFT_KEY, quickDraft)
  }, [quickDraft])

  const commitHistory = useCallback((next: ReaderHistoryState) => {
    historyRef.current = next
    setHistoryState(next)
    saveReaderHistory(next)
  }, [])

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
    const h = historyRef.current
    if (
      h.index >= 0 &&
      h.index < h.entries.length &&
      h.entries[h.index].title === snapshot.title &&
      h.entries[h.index].scrollTop !== snapshot.top
    ) {
      const updatedEntries = h.entries.map((entry, i) => (i === h.index ? { ...entry, scrollTop: snapshot.top } : entry))
      const updated = { entries: updatedEntries, index: h.index }
      historyRef.current = updated
      saveReaderHistory(updated)
    }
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
      if (navKind === 'pop') {
        const h = historyRef.current
        const match = h.entries.findIndex((e) => e.navId === navId)
        if (match >= 0 && match !== h.index) {
          commitHistory({ entries: h.entries, index: match })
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

        const prev = historyRef.current
        let nextEntries: Array<ReaderHistoryEntry> = prev.entries
        let nextIndex = prev.index
        let restoreTop = 0

        const jump = jumpTargetRef.current
        jumpTargetRef.current = null

        if (jump && jump.index >= 0 && jump.index < prev.entries.length) {
          nextEntries = prev.entries.map((entry, i) =>
            i === jump.index ? { ...entry, title: a.title, navId } : entry,
          )
          nextIndex = jump.index
          restoreTop = nextEntries[nextIndex].scrollTop || loadArticleScroll(a.title)
        } else {
          switch (navKind) {
            case 'pop': {
              const byNavId = prev.entries.findIndex((e) => e.navId === navId)
              const byTitle =
                byNavId >= 0
                  ? byNavId
                  : prev.entries.findIndex((e) => e.title.toLowerCase() === a.title.toLowerCase())
              if (byTitle >= 0) {
                nextEntries = prev.entries.map((entry, i) =>
                  i === byTitle ? { ...entry, title: a.title, navId } : entry,
                )
                nextIndex = byTitle
                restoreTop = nextEntries[nextIndex].scrollTop || loadArticleScroll(a.title)
              } else {
                restoreTop = loadArticleScroll(a.title)
                nextEntries = [...prev.entries, { title: a.title, scrollTop: restoreTop, navId, desktopStack: !phoneRef.current }]
                nextIndex = nextEntries.length - 1
              }
              break
            }
            case 'init': {
              const byNavId = prev.entries.findIndex((e) => e.navId === navId)
              if (byNavId >= 0 && prev.entries[byNavId].title.toLowerCase() === a.title.toLowerCase()) {
                nextEntries = prev.entries.map((entry, i) =>
                  i === byNavId ? { ...entry, title: a.title } : entry,
                )
                nextIndex = byNavId
                restoreTop = nextEntries[nextIndex].scrollTop || loadArticleScroll(a.title)
              } else {
                restoreTop = loadArticleScroll(a.title)
                nextEntries = [{ title: a.title, scrollTop: restoreTop, navId, desktopStack: !phoneRef.current }]
                nextIndex = 0
              }
              break
            }
            case 'push': {
              const base = prev.index >= 0 ? prev.entries.slice(0, prev.index + 1) : []
              nextEntries = [...base, { title: a.title, scrollTop: 0, navId, desktopStack: !phoneRef.current }]
              nextIndex = nextEntries.length - 1
              restoreTop = 0
              break
            }
            case 'replace': {
              if (prev.entries.length === 0 || prev.index < 0) {
                nextEntries = [{ title: a.title, scrollTop: 0, navId, desktopStack: !phoneRef.current }]
                nextIndex = 0
              } else {
                nextEntries = prev.entries.map((entry, i) =>
                  i === prev.index ? { ...entry, title: a.title, scrollTop: 0, navId, desktopStack: !phoneRef.current } : entry,
                )
                nextIndex = prev.index
              }
              restoreTop = 0
              break
            }
          }
        }

        commitHistory({ entries: nextEntries, index: nextIndex })
        pendingScrollRef.current = { title: a.title, restoreTop, fragment, highlight }
        lastKnownScrollRef.current = { title: a.title, top: restoreTop }
        setLoadState({ status: 'loaded', requestedTitle: articleTitle, article: a })
      } catch (error_) {
        if (fetchSeqRef.current !== seq) { return }
        setLoadState({ status: 'error', requestedTitle: articleTitle, error: errorMessage(error_) })
      }
    })()
  }, [articleTitle, navId, navKind, navSeq, scrollTarget, flushScroll, commitHistory, onCanonicalArticle])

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

  // Replace the cached copy with the current revision from Wikipedia, keeping the scroll position.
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

  // A different article clears the refresh note (adjusting state during render).
  const [notedTitle, setNotedTitle] = useState(article?.title)
  if (notedTitle !== article?.title) {
    setNotedTitle(article?.title)
    setRefreshNote(null)
  }

  function go(delta: number) {
    const targetIdx = index + delta
    const target = history[targetIdx]
    const current = history[index]
    if (!target || !current) { return }
    flushScroll()
    if (!phone && current.desktopStack && target.desktopStack && target.navId !== current.navId) {
      onStepBrowserHistory(delta)
      return
    }
    jumpTargetRef.current = { index: targetIdx }
    onNavigateArticle(target.title, { mode: 'replace' })
  }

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
        const currentTitle = articleRef.current?.title
        setRawSelection(
          text && inArticle && currentTitle ? { title: currentTitle, state: { text, top: 0, left: 0 } } : null,
        )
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
        flushScroll()
        onNavigateArticle(title, { fragment })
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
    if (!sel || !text || sel.rangeCount === 0 || !contentRef.current || !scrollRef.current || !article) {
      setRawSelection(null)
      return
    }
    const range = sel.getRangeAt(0)
    if (!contentRef.current.contains(range.commonAncestorContainer)) { return }
    const rect = range.getBoundingClientRect()
    const box = scrollRef.current.getBoundingClientRect()
    setRawSelection({
      title: article.title,
      state: {
        text,
        // Above the selection, or below it when there is no room above.
        top:
          rect.top - box.top < 48
            ? rect.bottom - box.top + scrollRef.current.scrollTop + 4
            : rect.top - box.top + scrollRef.current.scrollTop - 44,
        left: Math.max(8, rect.left - box.left),
      },
    })
  }

  function clearSelection() {
    window.getSelection()?.removeAllRanges()
    setRawSelection(null)
  }

  return (
    <div className="flex h-full flex-col">
      {phone && mobile ? (
        <div className="flex h-12 shrink-0 items-center gap-1 border-b bg-background pr-1 pl-2">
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
          onMouseDown={() => setRawSelection(null)}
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
