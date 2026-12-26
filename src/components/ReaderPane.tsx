import { Loader2Icon } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { Domain, GraphNode } from '@/api'
import { QuickNoteComposer, WhisperPill } from '@/components/QuickNoteComposer'
import { AddedToast } from '@/components/SourceToast'
import { ArticleMeta } from '@/components/reader-pane/ArticleMeta'
import { ArticleOptionsMenu } from '@/components/reader-pane/ArticleOptionsMenu'
import { ConceptField } from '@/components/reader-pane/ConceptField'
import { SaveBookmark } from '@/components/reader-pane/SaveBookmark'
import { SaveButton } from '@/components/reader-pane/SaveButton'
import { ReaderToolbar } from '@/components/reader-pane/ReaderToolbar'
import { useConceptField } from '@/components/reader-pane/useConceptField'
import { useQuickNote } from '@/components/reader-pane/useQuickNote'
import { useReaderArticle } from '@/components/reader-pane/useReaderArticle'
import { isKnown, useSaveSource } from '@/components/reader-pane/useSaveSource'
import { useVerifiedHighlights } from '@/components/reader-pane/useVerifiedHighlights'
import type { ConceptFieldView } from '@/hooks/usePhoneReaderOverlays'
import { noteSourceOf } from '@/hooks/useSourceNotes'
import { useWebSourceRef } from '@/hooks/useWebSourceRef'
import type { HistoryMode, NavKind, ReaderSource } from '@/lib/router'
import { cn } from '@/lib/utils'

export interface ReaderScrollTarget {
  nonce: number
  title: string
  fragment?: string
  highlight?: { quote: string; paragraphId?: string }
  webSourceId?: string
}

export interface MobileReaderConfig {
  active: boolean
  composerOpen: boolean
  onComposerOpenChange: (open: boolean) => void
  conceptField: ConceptFieldView
  onConceptFieldChange: (view: ConceptFieldView) => void
  selectedNode: GraphNode | null
  onSelectDomain: (id: string | null) => void
  onNotesChanged: () => void
  onViewNodePanel: (nodeId: string) => void
  onCreateNodeForNote: (articleTitle: string) => Promise<GraphNode | null>
  graphError: string | null
  // The domain drawer's action slot: the Note pill renders there.
  actionSlot: HTMLElement | null
}

interface Props {
  source: ReaderSource | null
  navKind: NavKind
  scrollTarget: ReaderScrollTarget | null
  activeDomainId: string | null
  domains: Array<Domain>
  onMoveToDomain: (nodeId: string, from: string | null, to: string | null) => void
  onMakeDomain: (nodeId: string) => void
  onSelectNode: (id: string) => void
  onNavigateArticle: (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => void
  onCanonicalArticle: (title: string) => void
  onOpenWebSource: (id: string) => void
  onPreviewSaved: (previewUrl: string, webSourceId: string) => void
  onOpenSourcesList: () => void
  onPreviewUrl: (url: string) => void
  verified: string | null
  onVerifiedChange: (verified: string | null) => void
  sourceNotesOpen: boolean
  onToggleSourceNotes: () => void
  phone: boolean
  mobile?: MobileReaderConfig
  // The app brand, shown before the search field (mark only when the row is narrow).
  brand?: React.ReactNode
  // The app menu at the end of the desktop search row.
  menu?: React.ReactNode
}

export function ReaderPane({
  source,
  navKind,
  scrollTarget,
  activeDomainId,
  domains,
  onMoveToDomain,
  onMakeDomain,
  onSelectNode,
  onNavigateArticle,
  onCanonicalArticle,
  onOpenWebSource,
  onPreviewSaved,
  onOpenSourcesList,
  onPreviewUrl,
  verified: verifiedParam,
  onVerifiedChange,
  sourceNotesOpen,
  onToggleSourceNotes,
  phone,
  mobile,
  brand,
  menu,
}: Props) {
  const {
    scrollRef,
    contentRef,
    article,
    error,
    loadingTitle,
    html,
    refreshing,
    refreshNote,
    refresh,
    saving,
    save: savePage,
    openArticle,
    handleContentClick,
  } = useReaderArticle({ source, navKind, scrollTarget, onNavigateArticle, onCanonicalArticle, onPreviewSaved, phone })
  const verified = useVerifiedHighlights({
    article,
    isPreview: source?.kind === 'preview',
    contentRef,
    html,
    verified: verifiedParam,
    onVerifiedChange,
  })
  const loading = loadingTitle !== null
  const composerOpen = !!mobile?.composerOpen && !!article
  const noteSource = noteSourceOf(source)
  const savedRef = useWebSourceRef(source?.kind === 'web' ? source.id : null)
  const {
    quickDraft,
    setQuickDraft,
    quickSaving,
    quickError,
    quickStatus,
    clearQuickStatus,
    handleSaveQuickNote,
    openComposer,
    proseTapHandlers,
    handleSaveSourceNote,
  } = useQuickNote(mobile, composerOpen, activeDomainId, noteSource, onPreviewSaved)
  const articleTitle = article && !noteSource ? article.title : null
  const save = useSaveSource(articleTitle)
  const { destination, toast, setToast } = save
  const showInGraph = phone && mobile ? mobile.onViewNodePanel : onSelectNode
  const conceptField = useConceptField(mobile)
  const conceptFieldOpen = conceptField.view !== 'closed'
  const savePanel = { save, domains, activeDomainId, onShowInGraph: showInGraph }
  const optionsMenu = article && source && (
    <ArticleOptionsMenu
      article={article}
      source={source}
      phone={phone}
      verified={verified}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    />
  )

  return (
    <div className="flex h-full flex-col">
      <ReaderToolbar
        title={loadingTitle ?? article?.title ?? ''}
        loading={loading}
        phone={phone && !!mobile}
        brand={brand}
        saveControl={phone && mobile ? <SaveBookmark save={save} domains={domains} onOpenField={conceptField.showConcepts} /> : <SaveButton {...savePanel} />}
        menu={menu}
        notes={article && noteSource ? { open: sourceNotesOpen, onToggle: onToggleSourceNotes } : null}
        onOpenArticle={openArticle}
        onPreviewUrl={onPreviewUrl}
        onOpenWebSource={onOpenWebSource}
        onOpenSourcesList={onOpenSourcesList}
      />
      {phone && mobile?.graphError && (
        <p className="border-b bg-destructive/10 px-3 py-1 text-xs text-destructive">{mobile.graphError}</p>
      )}
      {loading && <div className="h-0.5 animate-pulse bg-primary/40" />}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          data-reading-web-source={article?.webSourceId}
          className={cn('relative flex-1', conceptFieldOpen ? 'overflow-hidden' : 'overflow-y-auto')}
          {...proseTapHandlers}
        >
          {error && <p className="p-4 text-sm text-destructive">{error}</p>}
          {!article && !error && !loadingTitle && (
            <div className="p-4 text-sm text-muted-foreground">
              <p>Search for a Wikipedia article or paste a link to start reading.</p>
            </div>
          )}
          {loadingTitle && (
            <div className="mx-auto max-w-[72ch] px-6 py-4" role="status" aria-live="polite">
              <h1 className="mb-1 text-3xl font-semibold text-muted-foreground">{loadingTitle}</h1>
              <div className="mb-6 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2Icon className="size-3 animate-spin" /> Loading article…
              </div>
              <div className="space-y-3">
                {[100, 95, 98, 80, 92, 60].map((w, i) => (
                  <div key={i} className="h-3 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
                ))}
              </div>
            </div>
          )}
          {article && !loadingTitle && (
            <article className={cn('reader-article prose prose-neutral mx-auto max-w-[72ch] px-6 py-4 dark:prose-invert', phone && 'pb-16')}>
              <div className="mb-4 flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h1 className="mb-0 min-w-0 flex-1 wrap-anywhere">{savedRef?.title ?? article.title}</h1>
                  {!phone && optionsMenu}
                </div>
                {phone && <ConceptField {...savePanel} field={conceptField} scrollRef={scrollRef} menu={optionsMenu} />}
                {source && (
                  <ArticleMeta
                    article={article}
                    source={source}
                    phone={phone}
                    verified={verified}
                    refreshing={refreshing}
                    refreshNote={refreshNote}
                    saving={saving}
                    onSave={() => void savePage()}
                    notes={phone && noteSource ? { open: sourceNotesOpen, onToggle: onToggleSourceNotes } : null}
                    menu={phone && noteSource && optionsMenu}
                  />
                )}
              </div>
              <div ref={contentRef} onClick={handleContentClick} dangerouslySetInnerHTML={{ __html: html }} />
            </article>
          )}
        </div>

        {phone && mobile?.active && article && !loadingTitle && !composerOpen && mobile.actionSlot &&
          createPortal(
            <WhisperPill hasDraft={quickDraft.trim().length > 0} onClick={openComposer} />,
            mobile.actionSlot,
          )}

        {!phone && toast && (
          <AddedToast
            added={toast}
            domains={domains}
            onMove={(to) => {
              onMoveToDomain(toast.nodeId, toast.domainId, to)
              setToast({ ...toast, domainId: to })
            }}
            onMakeDomain={() => {
              onMakeDomain(toast.nodeId)
              setToast({ ...toast, ownDomain: true })
            }}
            onView={() => {
              setToast(null)
              showInGraph(toast.nodeId)
            }}
            onDone={() => setToast(null)}
          />
        )}

        {phone && mobile?.active && quickStatus && !composerOpen && !conceptFieldOpen && (
          <div
            role="status"
            aria-live="polite"
            className="absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-6.5rem)] items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
          >
            <span className="truncate">{quickStatus.text}</span>
            {quickStatus.nodeId && (
              <button
                type="button"
                className="shrink-0 font-semibold text-blue-600 dark:text-blue-400"
                onClick={() => {
                  const id = quickStatus.nodeId
                  clearQuickStatus()
                  if (id) { mobile.onViewNodePanel(id) }
                }}
              >
                View
              </button>
            )}
          </div>
        )}
      </div>

      {phone && mobile && composerOpen && article && (
        <QuickNoteComposer
          articleTitle={article.title}
          articleNode={save.articleNode}
          unknownNode={isKnown(destination) ? null : destination}
          selectedNode={mobile.selectedNode}
          draft={quickDraft}
          onDraftChange={setQuickDraft}
          saving={quickSaving}
          error={quickError}
          onDismiss={() => mobile.onComposerOpenChange(false)}
          onSave={handleSaveQuickNote}
          onSaveToSource={noteSource ? handleSaveSourceNote : undefined}
        />
      )}
      {phone && <div ref={conceptField.setBarSlot} className="relative z-20 shrink-0" />}
    </div>
  )
}

