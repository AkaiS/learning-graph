import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { loadLastArticle, saveLastArticle } from '@/lib/persistence'
import {
  decideHistoryMode,
  formatRouteUrl,
  forLayout,
  mergeRoute,
  parseRoute,
  readerSourceOf,
  resolvePopstate,
  sameRoute,
} from '@/lib/router'
import type { HistoryMode, NavKind, RouteState } from '@/lib/router'

export interface NavigateResult {
  route: RouteState
  mode: 'push' | 'replace'
}

export interface RouterSnapshot {
  route: RouteState
  navKind: NavKind
}

function createInitialSnapshot(phone: boolean): RouterSnapshot {
  const parsed = parseRoute(window.location.search, window.location.hash)
  const last = readerSourceOf(parsed) ? null : loadLastArticle()
  const route = forLayout(last ? { ...parsed, article: last } : parsed, phone)

  if (route !== parsed) {
    window.history.replaceState(null, '', formatRouteUrl(route, phone, window.location.pathname))
  }
  if (route.article) {
    saveLastArticle(route.article)
  }

  return { route, navKind: 'init' }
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
      const nextRoute = forLayout(
        typeof update === 'function' ? update(current.route) : mergeRoute(current.route, update),
        phoneRef.current,
      )

      if (sameRoute(current.route, nextRoute) && explicitMode !== 'push') {
        return { route: current.route, mode: 'replace' }
      }

      const mode = decideHistoryMode(current.route, nextRoute, phoneRef.current, explicitMode)
      const url = formatRouteUrl(nextRoute, phoneRef.current, window.location.pathname)

      if (mode === 'push') {
        window.history.pushState(null, '', url)
      } else {
        window.history.replaceState(null, '', url)
      }

      if (nextRoute.article) {
        saveLastArticle(nextRoute.article)
      }

      const nextSnapshot: RouterSnapshot = {
        route: nextRoute,
        navKind: mode,
      }
      snapshotRef.current = nextSnapshot
      setSnapshot(nextSnapshot)
      return { route: nextRoute, mode }
    },
    [],
  )

  useEffect(() => {
    const onPopState = () => {
      const current = snapshotRef.current
      const popped = parseRoute(window.location.search, window.location.hash)
      const { route: resolved, needsUrlSync } = resolvePopstate(current.route, popped, phoneRef.current)

      if (needsUrlSync) {
        const url = formatRouteUrl(resolved, phoneRef.current, window.location.pathname)
        window.history.replaceState(null, '', url)
      }

      if (resolved.article) {
        saveLastArticle(resolved.article)
      }

      const nextSnapshot: RouterSnapshot = {
        route: resolved,
        navKind: 'pop',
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
    navKind: snapshot.navKind,
    navigate,
    stepHistory,
  }
}
