import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { EntryKind, Judgment, NodeEntry } from '@/api'
import { runCheck, useChecks } from '@/components/Judgment'
import { errorMessage } from '../../../shared/errorMessage'

export type Entries = Record<EntryKind, Array<NodeEntry>>
type EntriesUpdate = (e: Entries) => Entries

// The mounted list for each node id. A judge, answer, delete or quick-note call can finish
// while the panel is mounted or after the user left the node and came back.
const shownLists = new Map<string, (update: EntriesUpdate) => void>()

function updateShown(nodeId: string, update: EntriesUpdate) {
  shownLists.get(nodeId)?.(update)
}

function triggerCheckNote(
  nodeId: string,
  entryId: string,
  onNotesChanged: () => void,
  onJudged?: (judgment: Judgment) => void,
) {
  void runCheck(
    entryId,
    () => api.judgeNote(entryId),
    (judgment) => {
      updateShown(nodeId, (e) => ({
        ...e,
        notes: e.notes.map((y) => (y.id === entryId ? { ...y, judgment } : y)),
      }))
      onNotesChanged()
      onJudged?.(judgment)
    },
  )
}

// Saves a Note from outside NodePanel (mobile reader quick-note), keeping any mounted
// NodePanel list in sync and starting its background Note Judgment.
export async function saveQuickNote({
  nodeId,
  text,
  activeDomainId,
  onNotesChanged,
  onJudged,
}: {
  nodeId: string
  text: string
  activeDomainId: string | null
  onNotesChanged: () => void
  onJudged?: (judgment: Judgment) => void
}): Promise<NodeEntry> {
  const created = await api.createEntry('notes', nodeId, text, activeDomainId)
  updateShown(nodeId, (e) => ({ ...e, notes: [...e.notes, created] }))
  triggerCheckNote(nodeId, created.id, onNotesChanged, onJudged)
  onNotesChanged()
  return created
}

interface Options {
  nodeId: string
  activeDomainId: string | null
  onNotesChanged: () => void
}

// The selected node's notes and questions, loaded once per mount.
export function useNodeEntries({ nodeId, activeDomainId, onNotesChanged }: Options) {
  const [entries, setEntries] = useState<Entries>({ notes: [], questions: [] })
  const [error, setError] = useState<string | null>(null)
  const checks = useChecks()
  const listRef = useRef<HTMLDivElement>(null)
  // The entry saved last, scrolled into view once it renders.
  const savedId = useRef<string | null>(null)

  useEffect(() => {
    if (!savedId.current) { return }
    const el = listRef.current?.querySelector(`[data-entry-id="${savedId.current}"]`)
    if (!el) { return }
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    savedId.current = null
  }, [entries])

  useEffect(() => {
    let cancelled = false
    // Updates that arrive before the list loads, applied onto the loaded list.
    let pending: Array<EntriesUpdate> | null = []
    const receive = (update: EntriesUpdate) => (pending ? pending.push(update) : setEntries(update))
    shownLists.set(nodeId, receive)
    function flush(loaded: Entries) {
      const updates = pending ?? []
      pending = null
      setEntries(updates.reduce((e, update) => update(e), loaded))
    }
    Promise.all([api.listEntries('notes', nodeId, activeDomainId), api.listEntries('questions', nodeId)])
      .then(([notes, questions]) => !cancelled && flush({ notes, questions }))
      .catch((error_: unknown) => {
        if (cancelled) { return }
        flush({ notes: [], questions: [] })
        setError(errorMessage(error_))
      })
    return () => {
      cancelled = true
      if (shownLists.get(nodeId) === receive) { shownLists.delete(nodeId) }
    }
  }, [nodeId]) // eslint-disable-line react-hooks/exhaustive-deps

  function checkNote(id: string) {
    triggerCheckNote(nodeId, id, onNotesChanged)
  }

  function answerQuestion(id: string) {
    void checks.check(
      id,
      () => api.answerQuestion(id),
      (answer) =>
        updateShown(nodeId, (e) => ({
          ...e,
          questions: e.questions.map((y) => (y.id === id ? { ...y, answer } : y)),
        })),
    )
  }

  // Resolves true once the entry is saved, so the caller can clear its draft.
  async function save(kind: EntryKind, text: string) {
    try {
      const created = await api.createEntry(
        kind,
        nodeId,
        text,
        kind === 'notes' ? activeDomainId : null,
      )
      setEntries((e) => ({ ...e, [kind]: [...e[kind], created] }))
      savedId.current = created.id
      if (kind === 'notes') {
        checkNote(created.id)
        onNotesChanged()
      }
      else { answerQuestion(created.id) }
      setError(null)
      return true
    } catch (error_) {
      setError(errorMessage(error_))
      return false
    }
  }

  async function remove(kind: EntryKind, id: string) {
    if (!window.confirm(`Delete this ${kind === 'questions' ? 'question' : 'note'}?`)) { return }
    await api.deleteEntry(kind, id)
    updateShown(nodeId, (e) => ({ ...e, [kind]: e[kind].filter((x) => x.id !== id) }))
    if (kind === 'notes') { onNotesChanged() }
  }

  return { entries, error, listRef, checks, save, remove, checkNote, answerQuestion }
}
