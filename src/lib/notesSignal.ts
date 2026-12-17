// Notes change in many places (NodePanel, ConceptSheet, SourceNotesPanel, the phone quick
// composer). Each list, count and highlight that shows Notes subscribes here and reloads, so
// they agree without lifting state into App.
const listeners = new Set<() => void>()

export function emitNotesChanged(): void {
  // A snapshot: a listener that unsubscribes while running must not skip the next one.
  for (const listener of Array.from(listeners)) { listener() }
}

export function subscribeNotesChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
