import { Loader2Icon } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { Domain, GraphNode } from '@/api'
import { AddedToast } from '@/components/AddToGraph'
import { QuickNoteComposer, WhisperPill } from '@/components/QuickNoteComposer'
import { ArticleMeta } from '@/components/reader-pane/ArticleMeta'
import { ReaderToolbar } from '@/components/reader-pane/ReaderToolbar'
import { useAddArticle } from '@/components/reader-pane/useAddArticle'
import { useQuickNote } from '@/components/reader-pane/useQuickNote'
import { useReaderArticle } from '@/components/reader-pane/useReaderArticle'
import { useVerifiedHighlights } from '@/components/reader-pane/useVerifiedHighlights'
import { noteSourceOf } from '@/hooks/useSourceNotes'
import type { HistoryMode, NavKind, ReaderSource } from '@/lib/router'
import { cn } from '@/lib/utils'

export interface ReaderScrollTarget {
  nonce: number
  title: string
  fragment?: string
  highlight?: { quote: string; paragraphId?: string }
  // Set when the target is a Web Source: `title` is then only a label.
  webSourceId?: string
}

export interface MobileReaderConfig {
  active: boolean
  composerOpen: boolean
  onComposerOpenChange: (open: boolean) => void
  selectedNode: GraphNode | null
  onSelectDomain: (id: string | null) => void
  onNotesChanged: () => void
  onViewNodePanel: (nodeId: string) => void
  onCreateNodeForNote: (articleTitle: string) => Promise<GraphNode | null>
  graphError: string | null
  // The domain drawer's action slot: the Add/Note pill renders there.
  actionSlot: HTMLElement | null
}

interface Props {
  source: ReaderSource | null
  navKind: NavKind
  scrollTarget: ReaderScrollTarget | null
  nodes: Array<GraphNode>
  onAddArticleNode: (title: string) => Promise<GraphNode | null>
  activeDomainId: string | null
  domains: Array<Domain>
  onMoveToDomain: (nodeId: string, from: string | null, to: string | null) => void
  onMakeDomain: (nodeId: string) => void
  onSelectNode: (id: string) => void
  onNavigateArticle: (title: string, opts?: { fragment?: string; mode?: HistoryMode }) => void
  onCanonicalArticle: (title: string) => void
  onOpenWebSource: (id: string, mode?: HistoryMode) => void
  onOpenSourcesList: () => void
  onPreviewUrl: (url: string) => void
  // The `verified` URL param: 'all', a Concept Node id, or null.
  verified: string | null
  onVerifiedChange: (verified: string | null) => void
  sourceNotesOpen: boolean
  onToggleSourceNotes: () => void
  phone: boolean
  mobile?: MobileReaderConfig
  // The app brand, shown before the search field (mark only when the row is narrow).
  brand?: React.ReactNode
  // Extra controls at the end of the desktop search row.
  topBarExtra?: React.ReactNode
}

export function ReaderPane({
  source,
  navKind,
  scrollTarget,
  nodes,
  onAddArticleNode,
  activeDomainId,
  domains,
  onMoveToDomain,
  onMakeDomain,
  onSelectNode,
  onNavigateArticle,
  onCanonicalArticle,
  onOpenWebSource,
  onOpenSourcesList,
  onPreviewUrl,
  verified: verifiedParam,
  onVerifiedChange,
  sourceNotesOpen,
  onToggleSourceNotes,
  phone,
  mobile,
  brand,
  topBarExtra,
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
    save,
    openArticle,
    handleContentClick,
  } = useReaderArticle({ source, navKind, scrollTarget, onNavigateArticle, onCanonicalArticle, onOpenWebSource, phone })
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
  } = useQuickNote(mobile, composerOpen, activeDomainId, noteSource, (id) => onOpenWebSource(id, 'replace'))
  const { added, setAdded, adding, addArticleNow } = useAddArticle({
    phone,
    mobile,
    activeDomainId,
    onAddArticleNode,
    onAdded: clearQuickStatus,
  })

  const articleNode = article && !noteSource
    ? (nodes.find((n) => n.articleTitle === article.title) ??
      nodes.find((n) => !n.articleTitle && n.term.trim().toLowerCase() === article.title.toLowerCase()))
    : undefined

  return (
    <div className="flex h-full flex-col">
      <ReaderToolbar
        article={article}
        source={source}
        articleNode={articleNode}
        loadingTitle={loadingTitle}
        phone={phone && !!mobile}
        brand={brand}
        topBarExtra={topBarExtra}
        adding={adding}
        verified={verified}
        notesOpen={sourceNotesOpen}
        onToggleNotes={onToggleSourceNotes}
        onOpenArticle={openArticle}
        onPreviewUrl={onPreviewUrl}
        onOpenWebSource={onOpenWebSource}
        onOpenSourcesList={onOpenSourcesList}
        onSelectNode={onSelectNode}
        onAddArticle={(title) => void addArticleNow(title)}
      />
      {phone && mobile?.graphError && (
        <p className="border-b bg-destructive/10 px-3 py-1 text-xs text-destructive">{mobile.graphError}</p>
      )}
      {loading && <div className="h-0.5 animate-pulse bg-primary/40" />}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          className="relative flex-1 overflow-y-auto"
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
              <h1 className="mb-1">{article.title}</h1>
              {source && (
                <ArticleMeta
                  article={article}
                  source={source}
                  phone={phone && !!mobile}
                  verified={verified}
                  refreshing={refreshing}
                  refreshNote={refreshNote}
                  onRefresh={() => void refresh()}
                  saving={saving}
                  onSave={() => void save()}
                  notesOpen={sourceNotesOpen}
                  onToggleNotes={onToggleSourceNotes}
                />
              )}
              <div ref={contentRef} onClick={handleContentClick} dangerouslySetInnerHTML={{ __html: html }} />
            </article>
          )}
        </div>

        {phone && mobile?.active && article && !loadingTitle && !composerOpen && mobile.actionSlot &&
          createPortal(
            <WhisperPill
              hasDraft={quickDraft.trim().length > 0}
              inGraph={!!articleNode || !!noteSource}
              onClick={() => {
                if (!noteSource && !articleNode && !quickDraft.trim()) {
                  void addArticleNow(article.title)
                  return
                }
                openComposer()
              }}
            />,
            mobile.actionSlot,
          )}

        {added && (phone ? mobile?.active && !composerOpen : true) && (
          <AddedToast
            added={added}
            domains={domains}
            onMove={(to) => {
              onMoveToDomain(added.nodeId, added.domainId, to)
              setAdded({ ...added, domainId: to })
            }}
            onMakeDomain={() => {
              onMakeDomain(added.nodeId)
              setAdded({ ...added, ownDomain: true })
            }}
            onView={() => {
              setAdded(null)
              if (phone && mobile) { mobile.onViewNodePanel(added.nodeId) } else { onSelectNode(added.nodeId) }
            }}
            onDone={() => setAdded(null)}
          />
        )}

        {phone && mobile?.active && quickStatus && !added && !composerOpen && (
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
          articleNode={articleNode}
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
    </div>
  )
}

