import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { Dispatch, KeyboardEvent, PointerEvent, RefObject } from 'react'
import { api } from '@/api'
import { useDrag } from '@/hooks/useDrag'
import { cleanArticle } from '@/lib/cleanArticle'
import { createLatest } from '@/lib/latest'
import { isElement } from '@/lib/utils'
import { loadTutorLayout, saveTutorLayout } from '@/lib/persistence'
import {
  SIDE_COLLAPSE_WIDTH,
  chatBounds,
  clampSideWidth,
  clampChatHeight,
  createInitialTutorState,
  fitLatestChatHeight,
  tutorReducer,
} from '@/lib/tutorModel'
import type { ChatBounds, TutorAction, TutorState } from '@/lib/tutorModel'
import { errorMessage } from '../../../shared/errorMessage'

export interface ChatLayout {
  columnRef: RefObject<HTMLElement | null>
  listRef: RefObject<HTMLDivElement | null>
  composerRef: RefObject<HTMLFormElement | null>
  // null until the first layout pass measures the latest tutor message.
  height: number | null
  expanded: boolean
  toggleExpanded: () => void
  startDrag: (e: PointerEvent<HTMLElement>) => void
  onHandleKeyDown: (e: KeyboardEvent<HTMLElement>) => void
}

export interface SideLayout {
  workspaceRef: RefObject<HTMLElement | null>
  // The width the sidebar renders at: the learner's width, narrowed to fit the workspace.
  width: number
  // The pointer is past the collapse threshold; releasing collapses the sidebar to the rail.
  collapsing: boolean
  startDrag: (e: PointerEvent<HTMLElement>) => void
  onHandleKeyDown: (e: KeyboardEvent<HTMLElement>) => void
}

export type GraphArticleLoad =
  | { title: string; status: 'loading' }
  | { title: string; status: 'ready'; heading: string; html: string }
  | { title: string; status: 'error'; message: string }

// The tutor session outlives the workspace: Graph and back, or a resize through the phone
// layout, remounts TutorWorkspace and picks the conversation and draft up from here.
let session: TutorState | null = null

// State, persistence, resizing and the D shortcut for the tutor workspace.
export function useTutorWorkspace() {
  const [state, dispatch] = useReducer(
    tutorReducer,
    undefined,
    () => session ?? createInitialTutorState(loadTutorLayout()),
  )
  const { tab, sideWidth, sideOpen } = state

  useEffect(() => {
    session = state
  }, [state])

  useEffect(() => {
    saveTutorLayout({ tab, sideWidth, sideOpen })
  }, [tab, sideWidth, sideOpen])

  useSidebarShortcut(dispatch)
  const chat = useChatResize(state.messages.length)
  const side = useSideResize(sideWidth, sideOpen, dispatch)
  const graphArticle = useGraphArticle(state.article.kind === 'wikipedia' ? state.article.title : null)

  return { state, dispatch, chat, side, graphArticle }
}

// D toggles the reference sidebar unless the learner is typing.
function useSidebarShortcut(dispatch: Dispatch<TutorAction>) {
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'd' && e.key !== 'D')) { return }
      if (isElement(e.target) && e.target.closest('input, textarea, select, [contenteditable]')) { return }
      e.preventDefault()
      dispatch({ type: 'toggleSide' })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [dispatch])
}

function isScrolledToBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 8
}

// `auto` fits the latest tutor message and refits whenever the layout or the messages
// change size; a drag or arrow key makes the height `manual`; `expanded` follows the maximum.
type ChatSizeMode = 'auto' | 'manual' | 'expanded'

// The chat list's height, set by dragging the handle above it. The composer is a sibling
// below the list, so the height is clamped against the composer's current height and the
// composer is never squeezed.
function useChatResize(messageCount: number): ChatLayout {
  const columnRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLFormElement>(null)
  const [size, setSize] = useState<{ height: number; mode: ChatSizeMode } | null>(null)
  // Whether the list was scrolled to the bottom before the last height change.
  const stickToBottom = useRef(true)
  const { start: trackDrag } = useDrag()

  const measure = useCallback((): ChatBounds => {
    return chatBounds(columnRef.current?.clientHeight ?? 0, composerRef.current?.offsetHeight ?? 0)
  }, [])

  const apply = useCallback((next: (bounds: ChatBounds) => number) => {
    if (listRef.current) { stickToBottom.current = isScrolledToBottom(listRef.current) }
    const bounds = measure()
    const height = clampChatHeight(next(bounds), bounds)
    setSize({ height, mode: height >= bounds.max - 2 ? 'expanded' : 'manual' })
  }, [measure])

  const fitLatest = useCallback((): number => {
    const tutorMessages = listRef.current?.querySelectorAll<HTMLElement>('[data-tutor-message]') ?? []
    const latest = [...tutorMessages].at(-1)?.offsetHeight ?? null
    return fitLatestChatHeight(latest, columnRef.current?.clientHeight ?? 0, composerRef.current?.offsetHeight ?? 0)
  }, [])

  useLayoutEffect(() => {
    const list = listRef.current
    if (list && stickToBottom.current) { list.scrollTop = list.scrollHeight }
  }, [size])

  useLayoutEffect(() => {
    const list = listRef.current
    if (list) { list.scrollTop = list.scrollHeight }
  }, [messageCount])

  // ResizeObserver reports each element once on observe, before the first paint, and again
  // whenever the window, the composer (a growing draft, new attachments) or the messages
  // (a new turn, a turn rewrapping at a new width) change size. An `auto` chat refits the
  // latest tutor message; any other height is clamped again, an expanded chat at its maximum.
  useEffect(() => {
    const column = columnRef.current
    const composer = composerRef.current
    const messages = listRef.current?.firstElementChild
    if (!column || !composer) { return }
    const observer = new ResizeObserver(() => {
      if (listRef.current) { stickToBottom.current = isScrolledToBottom(listRef.current) }
      const bounds = measure()
      const fitted = fitLatest()
      setSize((prev) => {
        if (!prev || prev.mode === 'auto') {
          return prev?.height === fitted ? prev : { height: fitted, mode: 'auto' }
        }
        const height = clampChatHeight(prev.mode === 'expanded' ? bounds.max : prev.height, bounds)
        return height === prev.height ? prev : { height, mode: prev.mode }
      })
    })
    observer.observe(column)
    observer.observe(composer)
    if (messages) { observer.observe(messages) }
    return () => observer.disconnect()
  }, [measure, fitLatest])

  const expanded = size?.mode === 'expanded'
  const toggleExpanded = useCallback(() => {
    stickToBottom.current = true
    setSize(expanded ? { height: fitLatest(), mode: 'auto' } : { height: measure().max, mode: 'expanded' })
  }, [expanded, fitLatest, measure])

  const startDrag = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (isElement(e.target) && e.target.closest('button')) { return }
      const startY = e.clientY
      const startHeight = listRef.current?.offsetHeight ?? 0
      trackDrag(e, 'y', (ev) => apply(() => startHeight + (startY - ev.clientY)), () => {})
    },
    [apply, trackDrag],
  )

  const onHandleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      // The Expand/Restore button inside the handle handles its own Enter.
      if (e.target !== e.currentTarget) { return }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        const delta = e.key === 'ArrowUp' ? 32 : -32
        apply(() => (listRef.current?.offsetHeight ?? 0) + delta)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        toggleExpanded()
      }
    },
    [apply, toggleExpanded],
  )

  return {
    columnRef,
    listRef,
    composerRef,
    height: size?.height ?? null,
    expanded,
    toggleExpanded,
    startDrag,
    onHandleKeyDown,
  }
}

// One width for both tabs: dragging changes it, and dragging past SIDE_COLLAPSE_WIDTH
// collapses the sidebar to the rail while keeping the width it had before the drag.
// The stored width is the learner's choice; a narrower window renders it narrower without
// forgetting it, and drags and arrow keys start from the rendered width.
function useSideResize(sideWidth: number, sideOpen: boolean, dispatch: Dispatch<TutorAction>): SideLayout {
  const workspaceRef = useRef<HTMLElement>(null)
  const [workspaceWidth, setWorkspaceWidth] = useState<number | null>(null)
  const [collapsing, setCollapsing] = useState(false)
  const { start: trackDrag, stop: stopDrag } = useDrag()
  const width = clampSideWidth(sideWidth, workspaceWidth)

  useLayoutEffect(() => {
    const workspace = workspaceRef.current
    if (!workspace) { return }
    const read = () => setWorkspaceWidth(workspace.clientWidth)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(workspace)
    return () => observer.disconnect()
  }, [])

  // Closing the sidebar mid-drag (D) unmounts the handle, so the drag ends here.
  useEffect(() => {
    if (!sideOpen) { stopDrag() }
  }, [sideOpen, stopDrag])

  const startDrag = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const workspace = workspaceRef.current
      if (!workspace) { return }
      const currentWorkspaceWidth = workspace.clientWidth
      const startX = e.clientX
      const startWidth = clampSideWidth(sideWidth, currentWorkspaceWidth)
      let raw = startWidth
      trackDrag(
        e,
        'x',
        (ev) => {
          raw = startWidth + (startX - ev.clientX)
          setCollapsing(raw < SIDE_COLLAPSE_WIDTH)
          dispatch({ type: 'resizeSide', width: raw, workspaceWidth: currentWorkspaceWidth })
        },
        () => {
          setCollapsing(false)
          if (raw < SIDE_COLLAPSE_WIDTH) {
            dispatch({ type: 'resizeSide', width: sideWidth, workspaceWidth: null })
            dispatch({ type: 'setSideOpen', open: false })
          }
        },
      )
    },
    [sideWidth, dispatch, trackDrag],
  )

  const onHandleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') { return }
      e.preventDefault()
      dispatch({ type: 'resizeSide', width: width + (e.key === 'ArrowLeft' ? 24 : -24), workspaceWidth })
    },
    [width, workspaceWidth, dispatch],
  )

  return { workspaceRef, width, collapsing, startDrag, onHandleKeyDown }
}

// The cleaned Wikipedia article of a Concept Node opened in the Articles tab.
function useGraphArticle(title: string | null): GraphArticleLoad | null {
  const [loaded, setLoaded] = useState<
    { title: string; heading: string; html: string } | { title: string; error: string } | null
  >(null)

  useEffect(() => {
    if (!title) { return }
    const latest = createLatest()
    void latest.start(api.getArticle(title), {
      // A redirect resolves to the canonical title, which heads the article.
      done: (article) => setLoaded({ title, heading: article.title, html: cleanArticle(article.html) }),
      failed: (error) => setLoaded({ title, error: errorMessage(error) }),
    })
    return () => latest.cancel()
  }, [title])

  if (!title) { return null }
  if (!loaded || loaded.title !== title) { return { title, status: 'loading' } }
  return 'html' in loaded
    ? { title, status: 'ready', heading: loaded.heading, html: loaded.html }
    : { title, status: 'error', message: loaded.error }
}
