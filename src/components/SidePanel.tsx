import { BookOpenIcon, Loader2Icon } from 'lucide-react'
import { SourceNotes } from '@/components/SourceNotes'
import { SavedPage } from '@/components/side-panel/SavedPage'
import { UnsavedPage } from '@/components/side-panel/UnsavedPage'
import { useLiveQuotes } from '@/components/side-panel/useLiveQuotes'
import { usePageSessions } from '@/components/side-panel/usePageSessions'
import { Button } from '@/components/ui/button'
import { ConceptCatalogContext, useStandaloneConceptCatalog } from '@/hooks/useConceptCatalog'
import { hasDraft, isOpenPage, pageKey, sessionTitle } from '@/lib/pageSessions'
import type { PanelState } from '@/lib/pageSessions'
import { extractWikipediaTitle } from '../../shared/webUrl'

const noop = () => {}

/**
 * Learning Graph in Chrome's side panel (`/?embed=sidepanel`): it reads the page in the tab
 * beside it and takes Notes on it. Nothing is written until "Save page" or the first Note.
 */
export function SidePanel() {
  const { state, session, host, hostError, dispatch, readAgain, lookUpAgain, savePage, saveNote } = usePageSessions()
  const catalog = useStandaloneConceptCatalog(state.revision)
  const open = session !== null && isOpenPage(state, session.key)
  const quotes = useLiveQuotes(open ? (session.source?.id ?? null) : null, host)

  return (
    <ConceptCatalogContext value={catalog}>
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <OtherPages state={state} onShow={(key) => dispatch({ type: 'show', key })} />
        {hostError && <p role="alert" className="border-b p-3 text-xs text-destructive">{hostError}</p>}
        {!session && <TabNotice state={state} onOpenApp={host.openApp} />}
        {session && (
          <>
            <header className="max-h-[60%] shrink-0 space-y-2 overflow-y-auto border-b p-3">
              <h1 className="line-clamp-2 text-sm font-semibold">{sessionTitle(session)}</h1>
              {session.lookup.status === 'loading' && (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" /> Looking up this page…
                </p>
              )}
              {session.lookup.status === 'failed' && (
                <div role="alert" className="space-y-2">
                  <p className="text-xs text-destructive">Learning Graph did not answer.</p>
                  <Button size="sm" variant="outline" onClick={lookUpAgain}>Try again</Button>
                </div>
              )}
              {session.source && (
                <SavedPage
                  key={session.key}
                  source={session.source}
                  quotes={quotes}
                  open={open}
                  onOpenApp={host.openApp}
                  onCorrected={(source) => dispatch({ type: 'place-corrected', key: session.key, source })}
                />
              )}
              {session.lookup.status === 'done' && !session.source && (
                <UnsavedPage
                  session={session}
                  open={open}
                  canRead={state.tab?.access !== 'none'}
                  onRead={readAgain}
                  onAllowSite={host.allowSite}
                  onEdit={(field, text) => dispatch({ type: 'edit-place', key: session.key, field, text })}
                  onSave={savePage}
                />
              )}
              {open && state.tab?.access === 'tab' && (
                <button type="button" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={host.allowSite}>
                  Always allow on {new URL(session.url).host}
                </button>
              )}
            </header>
            <SourceNotes
              key={session.key}
              webSourceId={session.source?.id ?? null}
              draft={session.draft}
              nodeIds={session.nodeIds}
              saveError={session.saveError}
              canSave={!session.saving && (session.source !== null || session.page !== null)}
              phone={false}
              onDraftChange={(draft) => dispatch({ type: 'draft', key: session.key, draft })}
              onNodeIdsChange={(nodeIds) => dispatch({ type: 'link', key: session.key, nodeIds })}
              onSave={saveNote}
              onNotesChanged={noop}
              onOpenPassage={({ quote, webSourceId }) => {
                if (open) { quotes.show(quote) }
                else if (webSourceId) { host.openApp(`/?src=${encodeURIComponent(webSourceId)}&verified=all#read`) }
              }}
            />
          </>
        )}
      </div>
    </ConceptCatalogContext>
  )
}

/** Shown while a draft keeps the panel on a page the tab has left, and for drafts on pages not shown. */
function OtherPages({ state, onShow }: { state: PanelState; onShow: (key: string | null) => void }) {
  const { tab, shownKey, sessions } = state
  const drafts = Object.values(sessions).filter((session) => session.key !== shownKey && hasDraft(session))
  const away = tab !== null && shownKey !== null && !isOpenPage(state, shownKey)
  if (!away && drafts.length === 0) { return null }
  return (
    <div role="status" className="space-y-1.5 border-b bg-amber-50 p-3 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
      {away && (
        <div className="space-y-1.5">
          <p>The browser is on another page. A note here is saved to the page named below.</p>
          <Button size="sm" variant="outline" onClick={() => onShow(pageKey(tab.url))}>Show the open page</Button>
        </div>
      )}
      {drafts.map((session) => (
        <p key={session.key}>
          Unsaved note on “{sessionTitle(session)}”.{' '}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => onShow(session.key)}>
            Continue writing
          </button>
        </p>
      ))}
    </div>
  )
}

function TabNotice({ state: { tab }, onOpenApp }: { state: PanelState; onOpenApp: (path: string) => void }) {
  if (!tab) { return <p role="status" className="p-3 text-sm text-muted-foreground">Waiting for the browser tab…</p> }
  const article = /^https?:/i.test(tab.url) ? extractWikipediaTitle(tab.url) : null
  if (article !== null) {
    return (
      <div className="space-y-2 p-3">
        <h1 className="text-sm font-semibold">{article}</h1>
        <p className="text-sm text-muted-foreground">Wikipedia articles open in the Learning Graph reader.</p>
        <Button size="sm" onClick={() => onOpenApp(`/?article=${encodeURIComponent(article)}#read`)}>
          <BookOpenIcon /> Open in Learning Graph
        </Button>
      </div>
    )
  }
  return (
    <p className="p-3 text-sm text-muted-foreground">
      Learning Graph cannot see this tab. Open the page you are studying, then click the Learning Graph button in Chrome’s toolbar to read it.
    </p>
  )
}
