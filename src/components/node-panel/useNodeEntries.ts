import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { api } from '@/api'
import type { EntryKind, NodeEntry, SourceAnchor } from '@/api'
import type { useChecks } from '@/components/Judgment'
import { errorMessage } from '../../../shared/errorMessage'

export type Entries = Record<EntryKind, Array<NodeEntry>>
export type SetEntries = Dispatch<SetStateAction<Entries>>

interface Options {
  nodeId: string
  activeDomainId: string | null
  checks: ReturnType<typeof useChecks>
  onExplanationsChanged: () => void
  // setEntries of the panel mounted now. A judge, answer or delete call can finish after
  // the user left the node and came back, and its result belongs on the remounted list.
  shownEntriesRef: RefObject<SetEntries | null>
}

// The selected node's notes and questions, loaded once per mount.
export function useNodeEntries({ nodeId, activeDomainId, checks, onExplanationsChanged, shownEntriesRef }: Options) {
  const [entries, setEntries] = useState<Entries>({ explanations: [], questions: [] })
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  // The entry saved last, scrolled into view once it renders.
  const savedId = useRef<string | null>(null)

  useLayoutEffect(() => {
    shownEntriesRef.current = setEntries
    return () => {
      shownEntriesRef.current = null
    }
  }, [shownEntriesRef])
  const updateShown: SetEntries = (update) => shownEntriesRef.current?.(update)

  useEffect(() => {
    if (!savedId.current) { return }
    const el = listRef.current?.querySelector(`[data-entry-id="${savedId.current}"]`)
    if (!el) { return }
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    savedId.current = null
  }, [entries])

  useEffect(() => {
    let cancelled = false
    Promise.all([api.listEntries('explanations', nodeId, activeDomainId), api.listEntries('questions', nodeId)])
      .then(([explanations, questions]) => !cancelled && setEntries({ explanations, questions }))
      .catch((error_: unknown) => !cancelled && setError(errorMessage(error_)))
    return () => {
      cancelled = true
    }
  }, [nodeId]) // eslint-disable-line react-hooks/exhaustive-deps

  function checkExplanation(id: string) {
    void checks.check(
      id,
      () => api.judgeExplanation(id),
      (judgment) => {
        updateShown((e) => ({
          ...e,
          explanations: e.explanations.map((y) => (y.id === id ? { ...y, judgment } : y)),
        }))
        onExplanationsChanged()
      },
    )
  }

  function answerQuestion(id: string) {
    void checks.check(
      id,
      () => api.answerQuestion(id),
      (answer) =>
        updateShown((e) => ({
          ...e,
          questions: e.questions.map((y) => (y.id === id ? { ...y, answer } : y)),
        })),
    )
  }

  // Resolves true once the entry is saved, so the caller can clear its draft.
  async function save(kind: EntryKind, text: string, anchor: SourceAnchor | null) {
    try {
      const created = await api.createEntry(
        kind,
        nodeId,
        text,
        anchor,
        kind === 'explanations' ? activeDomainId : null,
      )
      setEntries((e) => ({ ...e, [kind]: [...e[kind], created] }))
      savedId.current = created.id
      if (kind === 'explanations') {
        checkExplanation(created.id)
        onExplanationsChanged()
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
    updateShown((e) => ({ ...e, [kind]: e[kind].filter((x) => x.id !== id) }))
    if (kind === 'explanations') { onExplanationsChanged() }
  }

  return { entries, error, listRef, save, remove, checkExplanation, answerQuestion }
}
