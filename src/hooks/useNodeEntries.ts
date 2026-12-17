import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { api } from '@/api'
import type { EntryKind, Judgment, NodeEntry } from '@/api'
import { runCheck, useChecks } from '@/components/Judgment'
import { relinkNote } from '@/hooks/useSourceNotes'
import { emitNotesChanged, subscribeNotesChanged } from '@/lib/notesSignal'
import { errorMessage } from '../../shared/errorMessage'

export type Entries = Record<EntryKind, Array<NodeEntry>>
type EntriesUpdate = (e: Entries) => Entries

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
  const created = await api.createEntry('notes', nodeId, text, activeDomainId)
  updateShown(nodeId, (e) => ({ ...e, notes: [...e.notes, created] }))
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
  const [error, setError] = useState<string | null>(null)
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
    let cancelled = false
    let pending: Array<EntriesUpdate> | null = []
    const receive = (update: EntriesUpdate) => (pending ? pending.push(update) : setEntries(update))
    shownLists.set(nodeId, receive)
    function flush(loaded: Entries) {
      const updates = pending ?? []
      pending = null
      setEntries(updates.reduce((e, update) => update(e), loaded))
    }
    listEntries(nodeId)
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
  }, [nodeId])

  const listNotes = useEffectEvent((id: string) => api.listEntries('notes', id, activeDomainId))

  // A Note linked or unlinked elsewhere (say, in SourceNotesPanel) joins or leaves this list.
  useEffect(() => {
    let seq = 0
    const unsubscribe = subscribeNotesChanged(() => {
      const mine = ++seq
      listNotes(nodeId)
        .then((notes) => {
          if (mine === seq) { setEntries((e) => ({ ...e, notes })) }
        })
        .catch(() => {})
    })
    return () => {
      seq++
      unsubscribe()
    }
  }, [nodeId])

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

  // A Note with `webSourceId` is written on that Web Source and judged against it.
  async function save(kind: EntryKind, text: string, webSourceId: string | null = null) {
    try {
      const created =
        kind === 'notes' && webSourceId
          ? await api.createNote(text, webSourceId, [nodeId], activeDomainId)
          : await api.createEntry(kind, nodeId, text, kind === 'notes' ? activeDomainId : null)
      setEntries((e) => ({ ...e, [kind]: [...e[kind], created] }))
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
    await api.deleteEntry(kind, id)
    updateShown(nodeId, (e) => ({ ...e, [kind]: e[kind].filter((x) => x.id !== id) }))
    if (kind === 'notes') {
      emitNotesChanged()
      onNotesChanged()
    }
  }

  // Unlinking this Concept Node drops the Note from this list.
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

  return { entries, error, listRef, checks, save, remove, checkNote, answerQuestion, relink }
}
