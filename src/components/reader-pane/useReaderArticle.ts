import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { api } from '@/api'
import type { Article } from '@/api'
import type { MobileReaderConfig, ReaderScrollTarget } from '@/components/ReaderPane'
import { clearPassageHighlight, isElement, showPassage } from '@/components/reader-pane/passageHighlight'
import { parseArticleLink } from '@/lib/articleLinks'
import { cleanArticle } from '@/lib/cleanArticle'
import { loadArticleScroll, saveArticleScroll, saveLastArticle, subscribePageHide } from '@/lib/persistence'
import type { HistoryMode, NavKind } from '@/lib/router'
import { errorMessage } from '../../../shared/errorMessage'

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

interface Options {
  articleTitle: string | null
  navKind: NavKind
  scrollTarget: ReaderScrollTarget | null
  onNavigateArticle: (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => void
  onCanonicalArticle: (title: string) => void
  phone: boolean
  mobile: MobileReaderConfig | undefined
}

export function useReaderArticle({
  articleTitle,
  navKind,
  scrollTarget,
  onNavigateArticle,
  onCanonicalArticle,
  phone,
  mobile,
}: Options) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'idle' })
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const [pillTucked, setPillTucked] = useState(false)

  const settled = matchesLoadState(articleTitle, loadState)
  const article = settled && loadState.status === 'loaded' ? loadState.article : null
  const error = settled && loadState.status === 'error' ? loadState.error : null
  const loadingTitle = articleTitle && !settled ? articleTitle : null

  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const pendingScrollRef = useRef<PendingScroll | null>(null)
  const lastScrollTop = useRef(0)
  const lastKnownScrollRef = useRef<{ title: string; top: number } | null>(null)
  const scrollPauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const scrollSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const appliedTargetNonce = useRef<number>(-1)
  const fetchSeqRef = useRef(0)

  const articleRef = useRef(article)
  const loadStateRef = useRef(loadState)
  useLayoutEffect(() => {
    articleRef.current = article
    loadStateRef.current = loadState
  })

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

  useEffect(() => () => {
    clearTimeout(scrollPauseTimer.current)
    clearTimeout(scrollSaveTimer.current)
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
      window.open(target.url, '_blank', 'noopener')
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
    pillTucked,
    openArticle,
    handleContentClick,
  }
}
