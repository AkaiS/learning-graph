import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { api } from '@/api'
import type { Article } from '@/api'
import type { ReaderScrollTarget } from '@/components/ReaderPane'
import { clearPassageHighlight, showPassage } from '@/components/reader-pane/passageHighlight'
import { rememberShownPreview, savePreview } from '@/hooks/useSourceNotes'
import { isElement } from '@/lib/utils'
import { parseArticleLink } from '@/lib/articleLinks'
import { cleanArticle } from '@/lib/cleanArticle'
import { loadArticleScroll, saveArticleScroll, saveLastArticle, subscribePageHide } from '@/lib/persistence'
import type { HistoryMode, NavKind, ReaderSource } from '@/lib/router'
import { errorMessage } from '../../../shared/errorMessage'
import { extractWikipediaTitle } from '../../../shared/webUrl'

interface PendingScroll {
  key: string
  restoreTop: number
  fragment?: string
  highlight?: { quote: string; paragraphId?: string }
}

type LoadState =
  | { status: 'idle' }
  | { status: 'loaded'; requested: ReaderSource; article: Article }
  | { status: 'error'; requested: ReaderSource; error: string }

function sameSource(a: ReaderSource, b: ReaderSource): boolean {
  if (a.kind === 'wikipedia' && b.kind === 'wikipedia') { return a.title.toLowerCase() === b.title.toLowerCase() }
  if (a.kind === 'web' && b.kind === 'web') { return a.id === b.id }
  return a.kind === 'preview' && b.kind === 'preview' && a.url === b.url
}

function matchesLoadState(source: ReaderSource | null, state: LoadState): boolean {
  if (!source || state.status === 'idle') { return false }
  if (sameSource(source, state.requested)) { return true }
  return (
    source.kind === 'wikipedia' &&
    state.status === 'loaded' &&
    !state.article.webSourceId &&
    state.article.title.toLowerCase() === source.title.toLowerCase()
  )
}

function scrollKey(source: ReaderSource, article: Article): string {
  if (source.kind === 'web') { return `web:${source.id}` }
  if (source.kind === 'preview') { return `preview:${source.url}` }
  return article.title
}

function targetMatches(target: ReaderScrollTarget, source: ReaderSource): boolean {
  if (target.webSourceId) { return source.kind === 'web' && source.id === target.webSourceId }
  return source.kind === 'wikipedia' && target.title.toLowerCase() === source.title.toLowerCase()
}

export function loadingLabel(source: ReaderSource): string {
  if (source.kind === 'wikipedia') { return source.title }
  if (source.kind === 'web') { return 'Saved page' }
  try {
    const url = new URL(source.url)
    return `${url.host}${url.pathname === '/' ? '' : url.pathname}`
  } catch {
    return source.url
  }
}

async function fetchArticle(source: ReaderSource): Promise<(Article & { previewId?: string }) | { savedAs: string; previewUrl: string }> {
  if (source.kind === 'wikipedia') { return api.getArticle(source.title) }
  if (source.kind === 'web') { return api.getWebSource(source.id) }
  const { source: saved } = await api.lookupWebSource(source.url)
  if (saved) { return { savedAs: saved.id, previewUrl: source.url } }
  const p = await api.previewWebSource(source.url)
  return { previewId: p.previewId, title: p.title, html: p.html, canonicalUrl: p.url, fetchedAt: p.fetchedAt, revision: null, siteName: p.siteName }
}

interface Options {
  source: ReaderSource | null
  navKind: NavKind
  scrollTarget: ReaderScrollTarget | null
  onNavigateArticle: (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => void
  onCanonicalArticle: (title: string) => void
  onPreviewSaved: (previewUrl: string, webSourceId: string) => void
  phone: boolean
}

export function useReaderArticle({
  source,
  navKind,
  scrollTarget,
  onNavigateArticle,
  onCanonicalArticle,
  onPreviewSaved,
  phone,
}: Options) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'idle' })
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const settled = matchesLoadState(source, loadState)
  const article = settled && loadState.status === 'loaded' ? loadState.article : null
  const error = settled && loadState.status === 'error' ? loadState.error : null
  const loadingTitle = source && !settled ? loadingLabel(source) : null

  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const pendingScrollRef = useRef<PendingScroll | null>(null)
  const lastKnownScrollRef = useRef<{ key: string; top: number } | null>(null)
  const scrollSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const appliedTargetNonce = useRef<number>(-1)
  const fetchSeqRef = useRef(0)

  const shownKeyRef = useRef<string | null>(null)
  const loadStateRef = useRef(loadState)
  useLayoutEffect(() => {
    shownKeyRef.current = source && article ? scrollKey(source, article) : null
    loadStateRef.current = loadState
  })

  const flushScroll = useCallback(() => {
    clearTimeout(scrollSaveTimer.current)
    const key = shownKeyRef.current
    const scroller = scrollRef.current
    const snapshot = key && scroller ? { key, top: scroller.scrollTop } : lastKnownScrollRef.current
    if (!snapshot) { return }
    saveArticleScroll(snapshot.key, snapshot.top)
  }, [])

  useEffect(() => () => clearTimeout(scrollSaveTimer.current), [])

  useEffect(() => subscribePageHide(flushScroll), [flushScroll])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) { return }
    const onScroll = () => {
      const top = scroller.scrollTop
      if (shownKeyRef.current) {
        lastKnownScrollRef.current = { key: shownKeyRef.current, top }
      }
      clearTimeout(scrollSaveTimer.current)
      scrollSaveTimer.current = setTimeout(flushScroll, 150)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      clearTimeout(scrollSaveTimer.current)
    }
  }, [phone, flushScroll])

  const sourceKind = source?.kind ?? null
  const sourceValue = source ? (source.kind === 'wikipedia' ? source.title : source.kind === 'web' ? source.id : source.url) : null
  const stableSource = useMemo<ReaderSource | null>(() => {
    if (!sourceKind || sourceValue === null) { return null }
    if (sourceKind === 'wikipedia') { return { kind: 'wikipedia', title: sourceValue } }
    if (sourceKind === 'web') { return { kind: 'web', id: sourceValue } }
    return { kind: 'preview', url: sourceValue }
  }, [sourceKind, sourceValue])

  // Only a new source or scroll target may restart a load. These read the latest props without
  // making the load effect depend on them.
  const currentNavKind = useEffectEvent(() => navKind)
  const reportCanonicalArticle = useEffectEvent(onCanonicalArticle)
  const reportPreviewSaved = useEffectEvent(onPreviewSaved)

  useEffect(() => {
    const current = stableSource
    const freshTarget =
      scrollTarget && scrollTarget.nonce !== appliedTargetNonce.current && current && targetMatches(scrollTarget, current)
        ? scrollTarget
        : null

    if (!current) {
      flushScroll()
      fetchSeqRef.current++
      clearPassageHighlight()
      return
    }

    const currentLoad = loadStateRef.current
    if (currentLoad.status === 'loaded' && matchesLoadState(current, currentLoad)) {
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
    const startedBy = currentNavKind()
    const fragment = freshTarget?.fragment
    const highlight = freshTarget?.highlight
    if (freshTarget) { appliedTargetNonce.current = freshTarget.nonce }
    clearPassageHighlight()

    void (async () => {
      try {
        const a = await fetchArticle(current)
        if (fetchSeqRef.current !== seq) { return }
        if ('savedAs' in a) {
          reportPreviewSaved(a.previewUrl, a.savedAs)
          return
        }
        if (current.kind === 'preview' && a.previewId) { rememberShownPreview(current.url, a.previewId) }
        if (current.kind === 'wikipedia') {
          saveLastArticle(a.title)
          if (a.title !== current.title) {
            reportCanonicalArticle(a.title)
          }
        }

        const key = scrollKey(current, a)
        const restoreTop = startedBy === 'pop' || startedBy === 'init' ? loadArticleScroll(key) : 0
        pendingScrollRef.current = { key, restoreTop, fragment, highlight }
        lastKnownScrollRef.current = { key, top: restoreTop }
        setLoadState({ status: 'loaded', requested: current, article: a })
      } catch (error_) {
        if (fetchSeqRef.current !== seq) { return }
        setLoadState({ status: 'error', requested: current, error: errorMessage(error_) })
      }
    })()
  }, [stableSource, scrollTarget, flushScroll])

  useLayoutEffect(() => {
    const pending = pendingScrollRef.current
    if (!pending || loadingTitle || !article || !source || scrollKey(source, article) !== pending.key) { return }
    pendingScrollRef.current = null
    if (pending.highlight && contentRef.current && showPassage(contentRef.current, pending.highlight)) { return }
    const target = pending.fragment ? document.getElementById(pending.fragment) : null
    if (target) { target.scrollIntoView() }
    else {
      scrollRef.current?.scrollTo(0, pending.restoreTop)
    }
  }, [loadingTitle, article, source])

  async function refresh() {
    if (!article || source?.kind !== 'wikipedia') { return }
    const before = article.revision
    const seq = fetchSeqRef.current
    setRefreshing(true)
    setRefreshNote(null)
    try {
      const a = await api.getArticle(article.title, true)
      if (fetchSeqRef.current !== seq) { return }
      const top = scrollRef.current?.scrollTop ?? 0
      setLoadState({ status: 'loaded', requested: { kind: 'wikipedia', title: a.title }, article: a })
      requestAnimationFrame(() => scrollRef.current?.scrollTo(0, top))
      setRefreshNote(
        a.revision !== null && a.revision === before ? 'Already the latest revision' : 'Updated to the latest revision',
      )
    } catch (error_) {
      if (fetchSeqRef.current !== seq) { return }
      setRefreshNote(`Refresh failed: ${errorMessage(error_)}`)
    } finally {
      setRefreshing(false)
    }
  }

  async function save() {
    if (source?.kind !== 'preview' || saving) { return }
    setSaving(true)
    setRefreshNote(null)
    try {
      onPreviewSaved(source.url, await savePreview(source.url))
    } catch (error_) {
      setRefreshNote(`Save failed: ${errorMessage(error_)}`)
    } finally {
      setSaving(false)
    }
  }

  const [notedTitle, setNotedTitle] = useState(article?.title)
  if (notedTitle !== article?.title) {
    setNotedTitle(article?.title)
    setRefreshNote(null)
  }

  const html = useMemo(() => (article ? cleanArticle(article.html) : ''), [article])

  function openArticle(title: string, opts?: { fragment?: string }) {
    flushScroll()
    onNavigateArticle(title, opts)
  }

  function handleContentClick(e: MouseEvent) {
    const link = isElement(e.target) ? e.target.closest('a') : null
    if (!link) { return }
    e.preventDefault()
    const target = parseArticleLink(link.getAttribute('href') ?? '')
    if (target?.kind === 'article') {
      if (article && target.title === article.title) {
        if (target.fragment) { document.getElementById(target.fragment)?.scrollIntoView({ behavior: 'smooth' }) }
      } else {
        openArticle(target.title, { fragment: target.fragment })
      }
    } else if (target?.kind === 'anchor') {
      document.getElementById(target.id)?.scrollIntoView({ behavior: 'smooth' })
    } else if (target?.kind === 'external') {
      const wikipediaTitle = extractWikipediaTitle(target.url)
      if (wikipediaTitle) { openArticle(wikipediaTitle) }
      else { window.open(target.url, '_blank', 'noopener') }
    }
  }

  return {
    scrollRef,
    contentRef,
    article,
    error,
    loadingTitle,
    html,
    refreshing,
    refreshNote,
    refresh,
    saving,
    save,
    openArticle,
    handleContentClick,
  }
}
