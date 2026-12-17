const listeners = new Set<() => void>()

export function emitNotesChanged(): void {
  for (const listener of Array.from(listeners)) { listener() }
}

export function subscribeNotesChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
