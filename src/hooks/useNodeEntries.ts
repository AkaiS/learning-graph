import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { api } from '@/api'
import type { EntryKind, Judgment, NodeEntry } from '@/api'
import { runCheck, useChecks } from '@/components/Judgment'
import { relinkNote } from '@/hooks/useSourceNotes'
import { createLatest } from '@/lib/latest'
import { emitNotesChanged, subscribeNotesChanged } from '@/lib/notesSignal'
import { readingBlockId } from '@/lib/readingPosition'
import { errorMessage } from '../../shared/errorMessage'

export type Entries = Record<EntryKind, Array<NodeEntry>>
type EntriesUpdate = (e: Entries) => Entries

const shownLists = new Map<string, (update: EntriesUpdate) => void>()

function updateShown(nodeId: string, update: EntriesUpdate) {
  shownLists.get(nodeId)?.(update)
}

/** The list may have loaded after the server stored the entry, and then it already holds it. */
const withEntry = (list: Array<NodeEntry>, created: NodeEntry) =>
  list.some((x) => x.id === created.id) ? list : [...list, created]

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
      emitNotesChanged()
      onNotesChanged()
      onJudged?.(judgment)
    },
  )
}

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
  const created = await api.createEntry('notes', nodeId, text, { domainId: activeDomainId })
  updateShown(nodeId, (e) => ({ ...e, notes: withEntry(e.notes, created) }))
  triggerCheckNote(nodeId, created.id, onNotesChanged, onJudged)
  emitNotesChanged()
  onNotesChanged()
  return created
}

interface Options {
  nodeId: string
  activeDomainId: string | null
  onNotesChanged: () => void
}

export function useNodeEntries({ nodeId, activeDomainId, onNotesChanged }: Options) {
  const [entries, setEntries] = useState<Entries>({ notes: [], questions: [] })
  const [failure, setFailure] = useState<{ nodeId: string; message: string } | null>(null)
  const checks = useChecks()
  const listRef = useRef<HTMLDivElement>(null)
  const savedId = useRef<string | null>(null)

  useEffect(() => {
    if (!savedId.current) { return }
    const el = listRef.current?.querySelector(`[data-entry-id="${savedId.current}"]`)
    if (!el) { return }
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    savedId.current = null
  }, [entries])

  const listEntries = useEffectEvent((id: string) =>
    Promise.all([api.listEntries('notes', id, activeDomainId), api.listEntries('questions', id)]),
  )

  useEffect(() => {
    const latest = createLatest()
    let pending: Array<EntriesUpdate> | null = []
    const receive = (update: EntriesUpdate) => (pending ? pending.push(update) : setEntries(update))
    shownLists.set(nodeId, receive)
    function flush(loaded: Entries) {
      const updates = pending ?? []
      pending = null
      setEntries(updates.reduce((e, update) => update(e), loaded))
    }
    void latest.start(listEntries(nodeId), {
      done: ([notes, questions]) => flush({ notes, questions }),
      failed: (error_) => {
        flush({ notes: [], questions: [] })
        setFailure({ nodeId, message: errorMessage(error_) })
      },
    })
    return () => {
      latest.cancel()
      if (shownLists.get(nodeId) === receive) { shownLists.delete(nodeId) }
    }
  }, [nodeId])

  const listNotes = useEffectEvent((id: string) => api.listEntries('notes', id, activeDomainId))

  useEffect(() => {
    const latest = createLatest()
    const unsubscribe = subscribeNotesChanged(() => {
      void latest.start(listNotes(nodeId), {
        done: (notes) => setEntries((e) => ({ ...e, notes })),
        failed: () => {},
      })
    })
    return () => {
      latest.cancel()
      unsubscribe()
    }
  }, [nodeId])

  // Every write below can finish after another node was opened, so it reports to the node it was made for.
  const setError = (message: string | null) => {
    if (message !== null) { setFailure({ nodeId, message }) }
    else { setFailure((f) => (f?.nodeId === nodeId ? null : f)) }
  }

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

  async function save(kind: EntryKind, text: string, webSourceId: string | null = null) {
    try {
      const reading = webSourceId ? { webSourceId, readingBlockId: readingBlockId(webSourceId) } : null
      const domainId = kind === 'notes' ? activeDomainId : null
      const created =
        kind === 'notes' && reading
          ? await api.createNote({ text, ...reading, nodeIds: [nodeId], domainId })
          : await api.createEntry(kind, nodeId, text, { domainId, ...reading })
      updateShown(nodeId, (e) => ({ ...e, [kind]: withEntry(e[kind], created) }))
      savedId.current = created.id
      if (kind === 'notes') {
        checkNote(created.id)
        emitNotesChanged()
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
    try {
      await api.deleteEntry(kind, id)
      updateShown(nodeId, (e) => ({ ...e, [kind]: e[kind].filter((x) => x.id !== id) }))
      if (kind === 'notes') {
        emitNotesChanged()
        onNotesChanged()
      }
      setError(null)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  async function relink(noteId: string, nodeIds: Array<string>) {
    try {
      const updated = await relinkNote(noteId, nodeIds, onNotesChanged)
      updateShown(nodeId, (e) => ({
        ...e,
        notes: updated.nodeIds.includes(nodeId)
          ? e.notes.map((y) => (y.id === noteId ? updated : y))
          : e.notes.filter((y) => y.id !== noteId),
      }))
      setError(null)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  return { entries, error: failure?.nodeId === nodeId ? failure.message : null, listRef, checks, save, remove, checkNote, answerQuestion, relink }
}
