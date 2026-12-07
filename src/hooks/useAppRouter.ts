import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { loadLastArticle, saveLastArticle } from '@/lib/persistence'
import { decideHistoryMode, formatRouteUrl, mergeRoute, parseRoute, resolvePopstate, sameRoute } from '@/lib/router'
import type { HistoryMode, NavKind, RouteState } from '@/lib/router'

const NEXT_NAV_ID_KEY = 'lg:nextNavId'

interface HistoryEnvelope {
  __lg: true
  navId: number
}

export interface NavigateResult {
  route: RouteState
  navId: number
  mode: 'push' | 'replace'
}

function readNavId(state: unknown): number | null {
  if (!state || typeof state !== 'object') { return null }
  if (!('__lg' in state) || state.__lg !== true || !('navId' in state)) { return null }
  const { navId } = state
  return typeof navId === 'number' && Number.isFinite(navId) ? navId : null
}

function allocateNavId(): number {
  try {
    const raw = sessionStorage.getItem(NEXT_NAV_ID_KEY)
    const parsed = raw ? Number.parseInt(raw, 10) : 0
    const next = Number.isFinite(parsed) && parsed > 0 ? parsed + 1 : 1
    sessionStorage.setItem(NEXT_NAV_ID_KEY, String(next))
    return next
  } catch {
    return Date.now()
  }
}

function makeEnvelope(navId: number): HistoryEnvelope {
  return { __lg: true, navId }
}

export interface RouterSnapshot {
  route: RouteState
  navId: number
  navKind: NavKind
  navSeq: number
}

function createInitialSnapshot(phone: boolean): RouterSnapshot {
  const parsed = parseRoute(window.location.search, window.location.hash)
  let route = parsed
  let upgradedArticle = false

  if (!parsed.article) {
    const last = loadLastArticle()
    if (last) {
      route = { ...parsed, article: last }
      upgradedArticle = true
    }
  } else {
    saveLastArticle(parsed.article)
  }

  const existingNavId = readNavId(window.history.state)
  const navId = existingNavId ?? allocateNavId()

  if (upgradedArticle) {
    const url = formatRouteUrl(route, phone, window.location.pathname)
    window.history.replaceState(makeEnvelope(navId), '', url)
  } else if (existingNavId === null) {
    window.history.replaceState(makeEnvelope(navId), '', window.location.href)
  }

  return { route, navId, navKind: 'init', navSeq: 0 }
}

export function useAppRouter(phone: boolean) {
  const phoneRef = useRef(phone)
  useLayoutEffect(() => {
    phoneRef.current = phone
  }, [phone])

  const [snapshot, setSnapshot] = useState<RouterSnapshot>(() => createInitialSnapshot(phone))
  const snapshotRef = useRef(snapshot)
  useLayoutEffect(() => {
    snapshotRef.current = snapshot
  }, [snapshot])

  const navigate = useCallback(
    (
      update: Partial<RouteState> | ((prev: RouteState) => RouteState),
      explicitMode: HistoryMode = 'auto',
    ): NavigateResult => {
      const current = snapshotRef.current
      const nextRoute =
        typeof update === 'function' ? update(current.route) : mergeRoute(current.route, update)

      if (sameRoute(current.route, nextRoute) && explicitMode !== 'push') {
        return { route: current.route, navId: current.navId, mode: 'replace' }
      }

      const mode = decideHistoryMode(current.route, nextRoute, phoneRef.current, explicitMode)
      const nextNavId = mode === 'push' ? allocateNavId() : current.navId
      const url = formatRouteUrl(nextRoute, phoneRef.current, window.location.pathname)

      if (mode === 'push') {
        window.history.pushState(makeEnvelope(nextNavId), '', url)
      } else {
        window.history.replaceState(makeEnvelope(nextNavId), '', url)
      }

      if (nextRoute.article) {
        saveLastArticle(nextRoute.article)
      }

      const nextSnapshot: RouterSnapshot = {
        route: nextRoute,
        navId: nextNavId,
        navKind: mode,
        navSeq: current.navSeq + 1,
      }
      snapshotRef.current = nextSnapshot
      setSnapshot(nextSnapshot)
      return { route: nextRoute, navId: nextNavId, mode }
    },
    [],
  )

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const current = snapshotRef.current
      const popped = parseRoute(window.location.search, window.location.hash)
      const { route: resolved, needsUrlSync } = resolvePopstate(current.route, popped, phoneRef.current)
      const poppedNavId = readNavId(event.state) ?? allocateNavId()

      if (needsUrlSync || readNavId(event.state) === null) {
        const url = formatRouteUrl(resolved, phoneRef.current, window.location.pathname)
        window.history.replaceState(makeEnvelope(poppedNavId), '', url)
      }

      if (resolved.article) {
        saveLastArticle(resolved.article)
      }

      const nextSnapshot: RouterSnapshot = {
        route: resolved,
        navId: poppedNavId,
        navKind: 'pop',
        navSeq: current.navSeq + 1,
      }
      snapshotRef.current = nextSnapshot
      setSnapshot(nextSnapshot)
    }

    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const stepHistory = useCallback((delta: number) => {
    window.history.go(delta)
  }, [])

  return {
    route: snapshot.route,
    navId: snapshot.navId,
    navKind: snapshot.navKind,
    navSeq: snapshot.navSeq,
    navigate,
    stepHistory,
  }
}
