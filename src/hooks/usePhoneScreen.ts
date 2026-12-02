import { useCallback, useSyncExternalStore } from 'react'

export type PhoneScreen = 'reader' | 'graph' | 'panel'

// pushState, unlike assigning location.hash, does not scroll to an element with that id.
const HASH: Record<PhoneScreen, string> = { reader: '#read', graph: '#graph', panel: '#panel' }

const pushed = new Set<() => void>()

function subscribe(onChange: () => void) {
  pushed.add(onChange)
  window.addEventListener('popstate', onChange)
  return () => {
    pushed.delete(onChange)
    window.removeEventListener('popstate', onChange)
  }
}

function current(): PhoneScreen {
  return location.hash === HASH.graph ? 'graph' : location.hash === HASH.panel ? 'panel' : 'reader'
}

export function usePhoneScreen(enabled: boolean): [PhoneScreen, (screen: PhoneScreen) => void] {
  const screen = useSyncExternalStore(subscribe, current)
  const setScreen = useCallback(
    (next: PhoneScreen) => {
      if (!enabled || current() === next) { return }
      history.pushState(history.state, '', HASH[next])
      for (const onChange of pushed) { onChange() }
    },
    [enabled],
  )
  return [enabled ? screen : 'reader', setScreen]
}
