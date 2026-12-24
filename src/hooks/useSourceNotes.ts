import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { CoursePlace, Judgment, NodeEntry, WebSourceSummary } from '@/api'
import { runCheck, useChecks } from '@/components/Judgment'
import { emitNotesChanged, subscribeNotesChanged } from '@/lib/notesSignal'
import { emitSourcesChanged } from '@/lib/sourcesSignal'
import { readingBlockId } from '@/lib/readingPosition'
import type { ReaderSource } from '@/lib/router'
import { errorMessage } from '../../shared/errorMessage'

export type NoteSource = { kind: 'web'; id: string } | { kind: 'unsaved'; key: string; previewUrl: string }

/** A page the server has previewed and not saved. `coursePlace` is the learner's corrected place. */
export interface PreviewedPage {
  url: string
  previewId: string
  coursePlace?: CoursePlace
}

export function noteSourceOf(source: ReaderSource | null): NoteSource | null {
  if (source?.kind === 'web') { return { kind: 'web', id: source.id } }
  if (source?.kind === 'preview') { return { kind: 'unsaved', key: source.url, previewUrl: source.url } }
  return null
}

const shownPreviewIds = new Map<string, string>()

export function rememberShownPreview(url: string, previewId: string): void {
  shownPreviewIds.set(url, previewId)
}

function shownPreviewId(url: string): string {
  const previewId = shownPreviewIds.get(url)
  if (!previewId) { throw new Error('This page preview is not loaded. Reopen the link and try again.') }
  return previewId
}

/** Saves the previewed page shown at `url` as a Web Source: the edition the learner was reading. */
export async function savePreview(url: string): Promise<string> {
  return (await savePage({ url, previewId: shownPreviewId(url) })).id
}

export async function savePage(page: PreviewedPage): Promise<WebSourceSummary> {
  const { source } = await api.captureWebSource(page)
  emitNotesChanged()
  emitSourcesChanged()
  return source
}

/** Saves a page with its first Note in one step, then judges the Note. */
export async function savePageWithNote(
  page: PreviewedPage,
  text: string,
  nodeIds: Array<string>,
  activeDomainId: string | null,
  onNotesChanged: () => void,
  onJudged?: (judgment: Judgment) => void,
): Promise<{ note: NodeEntry; source: WebSourceSummary }> {
  const saved = await api.captureNote({ ...page, text, nodeIds, domainId: activeDomainId })
  emitSourcesChanged()
  noteSaved(saved.note, onNotesChanged, onJudged)
  return saved
}

function noteSaved(note: NodeEntry, onNotesChanged: () => void, onJudged?: (judgment: Judgment) => void) {
  emitNotesChanged()
  onNotesChanged()
  judgeNote(note.id, onNotesChanged, onJudged)
}

export function judgeNote(noteId: string, onNotesChanged: () => void, onJudged?: (judgment: Judgment) => void) {
  void runCheck(
    noteId,
    () => api.judgeNote(noteId),
    (judgment) => {
      emitNotesChanged()
      onNotesChanged()
      onJudged?.(judgment)
    },
  )
}

/** Writes a Note on a Web Source (saving an unsaved page first), links it to `nodeIds`, and judges it. */
export async function saveSourceNote({
  source,
  text,
  nodeIds,
  activeDomainId,
  onNotesChanged,
  onJudged,
}: {
  source: NoteSource
  text: string
  nodeIds: Array<string>
  activeDomainId: string | null
  onNotesChanged: () => void
  onJudged?: (judgment: Judgment) => void
}): Promise<{ note: NodeEntry; webSourceId: string }> {
  if (source.kind === 'unsaved') {
    const page = { url: source.previewUrl, previewId: shownPreviewId(source.previewUrl) }
    const saved = await savePageWithNote(page, text, nodeIds, activeDomainId, onNotesChanged, onJudged)
    return { note: saved.note, webSourceId: saved.source.id }
  }
  const webSourceId = source.id
  const note = await api.createNote({ text, webSourceId, readingBlockId: readingBlockId(webSourceId), nodeIds, domainId: activeDomainId })
  noteSaved(note, onNotesChanged, onJudged)
  return { note, webSourceId }
}

/** Replaces the Concept Nodes a Note is linked to. Note text and judgment stay as they are. */
export async function relinkNote(noteId: string, nodeIds: Array<string>, onNotesChanged: () => void): Promise<NodeEntry> {
  const updated = await api.setNoteNodes(noteId, nodeIds)
  emitNotesChanged()
  onNotesChanged()
  return updated
}

/** The Notes written on one Web Source, oldest first, reloaded whenever Notes change. */
export function useSourceNotes({ webSourceId, onNotesChanged }: { webSourceId: string | null; onNotesChanged: () => void }) {
  const [loaded, setLoaded] = useState<{ id: string; notes: Array<NodeEntry> } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const checks = useChecks()
  const [pendingLinks, setPendingLinks] = useState<Record<string, Array<string>>>({})
  const linkSyncs = useRef(new Map<string, { latest: Array<string> }>())

  useEffect(() => {
    if (!webSourceId) { return }
    let seq = 0
    const load = () => {
      const mine = ++seq
      api
        .listWebSourceNotes(webSourceId)
        .then((notes) => {
          if (mine !== seq) { return }
          setLoaded({ id: webSourceId, notes })
          setError(null)
        })
        .catch((error_: unknown) => {
          if (mine === seq) { setError(errorMessage(error_)) }
        })
    }
    load()
    const unsubscribe = subscribeNotesChanged(load)
    return () => {
      seq++
      unsubscribe()
    }
  }, [webSourceId])

  const shown = webSourceId && loaded?.id === webSourceId ? loaded.notes : []
  const notes = shown.map((n) => (pendingLinks[n.id] ? { ...n, nodeIds: pendingLinks[n.id] } : n))

  function dropPending(id: string) {
    setPendingLinks(({ [id]: _dropped, ...rest }) => rest)
  }

  async function syncLinks(id: string, sync: { latest: Array<string> }) {
    try {
      for (;;) {
        const sent = sync.latest
        const updated = await api.setNoteNodes(id, sent)
        if (sync.latest !== sent) { continue }
        linkSyncs.current.delete(id)
        setLoaded((l) => l && { ...l, notes: l.notes.map((n) => (n.id === id ? updated : n)) })
        dropPending(id)
        setError(null)
        emitNotesChanged()
        onNotesChanged()
        return
      }
    } catch (error_) {
      linkSyncs.current.delete(id)
      dropPending(id)
      setError(errorMessage(error_))
      emitNotesChanged()
    }
  }

  async function run(action: () => Promise<void>) {
    try {
      await action()
      setError(null)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  return {
    notes,
    error,
    checks,
    checkNote: (id: string) => judgeNote(id, onNotesChanged),
    remove: (id: string) => {
      if (!window.confirm('Delete this note?')) { return }
      void run(async () => {
        await api.deleteEntry('notes', id)
        emitNotesChanged()
        onNotesChanged()
      })
    },
    relink: (id: string, nodeIds: Array<string>) => {
      setPendingLinks((p) => ({ ...p, [id]: nodeIds }))
      const running = linkSyncs.current.get(id)
      if (running) {
        running.latest = nodeIds
        return
      }
      const sync = { latest: nodeIds }
      linkSyncs.current.set(id, sync)
      void syncLinks(id, sync)
    },
  }
}
