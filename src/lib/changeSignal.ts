/** Tells every mounted list that data it loaded has changed on the server. */
export function createChangeSignal() {
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of Array.from(listeners)) { listener() }
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return { emit, subscribe }
}
