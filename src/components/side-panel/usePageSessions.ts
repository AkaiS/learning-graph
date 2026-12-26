import { useCallback, useEffect, useReducer, useState } from 'react'
import { api, isConflict } from '@/api'
import type { WebSourceSummary } from '@/api'
import { savePage, savePageWithNote, saveSourceNote } from '@/hooks/useSourceNotes'
import { placeOf } from '@/lib/coursePlaceFields'
import { NO_PAGES, pageToRead, panelReducer, shownSession } from '@/lib/pageSessions'
import type { PageSession } from '@/lib/pageSessions'
import { errorMessage } from '../../../shared/errorMessage'
import { createHost } from './host'

const noop = () => {}

/** Writes the session's page, its Note, or both. Returns the page's Web Source, or null when it was saved before. */
async function write(session: PageSession, note: string | null): Promise<WebSourceSummary | null> {
  if (session.source) {
    if (note !== null) {
      await saveSourceNote({
        source: { kind: 'web', id: session.source.id }, text: note, nodeIds: session.nodeIds, activeDomainId: null, onNotesChanged: noop,
      })
    }
    return null
  }
  if (!session.page) { throw new Error('This page has not been read yet.') }
  const { captured, preview } = session.page
  const coursePlace = session.fields ? placeOf(session.fields) : undefined
  const store = async (previewId: string) => {
    const page = { url: captured.url, previewId, coursePlace }
    return note === null ? savePage(page) : (await savePageWithNote(page, note, session.nodeIds, null, noop)).source
  }
  try {
    return await store(preview.previewId)
  } catch (error) {
    // The server drops a preview after a while. The snapshot is still here, so the same page is saved.
    if (!isConflict(error)) { throw error }
    return store((await api.previewBrowserPage(captured)).previewId)
  }
}

/** Follows the browser tab, reads the page in it, and saves pages and Notes. All replies go through `panelReducer`. */
export function usePageSessions() {
  const [host] = useState(createHost)
  const [state, dispatch] = useReducer(panelReducer, NO_PAGES)
  const [hostError, setHostError] = useState<string | null>(null)
  const { shownKey, revision } = state
  const session = shownSession(state)
  const shownUrl = session?.url

  useEffect(
    () =>
      host.listen({
        onTab: (tab) => {
          setHostError(null)
          dispatch({ type: 'tab', tab })
        },
        onError: setHostError,
      }),
    [host],
  )

  const lookUp = useCallback(async (key: string, url: string) => {
    const requestId = crypto.randomUUID()
    dispatch({ type: 'lookup', key, requestId })
    try {
      const { source } = await api.lookupWebSource(url)
      dispatch({ type: 'found', key, requestId, source })
    } catch {
      dispatch({ type: 'lookup-failed', key, requestId })
    }
  }, [])

  const read = useCallback(async (key: string, url: string) => {
    const requestId = crypto.randomUUID()
    dispatch({ type: 'reading', key, requestId })
    try {
      const captured = await host.capture(url)
      const preview = await api.previewBrowserPage(captured)
      dispatch({ type: 'read', key, requestId, page: { captured, preview } })
    } catch (error) {
      dispatch({ type: 'read-failed', key, requestId, message: errorMessage(error) })
    }
  }, [host])

  useEffect(() => {
    if (shownKey !== null && shownUrl !== undefined) { void lookUp(shownKey, shownUrl) }
  }, [shownKey, shownUrl, revision, lookUp])

  const readKey = pageToRead(state)
  useEffect(() => {
    if (readKey !== null && shownUrl !== undefined) { void read(readKey, shownUrl) }
  }, [readKey, shownUrl, read])

  async function save(note: string | null) {
    if (!session || session.saving) { return }
    const { key } = session
    dispatch({ type: 'saving', key })
    try {
      dispatch({ type: 'saved', key, source: await write(session, note), note })
    } catch (error) {
      dispatch({ type: 'save-failed', key, message: errorMessage(error) })
    }
  }

  return {
    state,
    session,
    host,
    hostError,
    dispatch,
    readAgain: () => session && void read(session.key, session.url),
    lookUpAgain: () => session && void lookUp(session.key, session.url),
    savePage: () => void save(null),
    saveNote: () => {
      const note = session?.draft.trim()
      if (note) { void save(note) }
    },
  }
}
