import { FileTextIcon, LockIcon, SearchIcon, SigmaIcon, XIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { Dispatch, KeyboardEvent, MouseEvent } from 'react'
import type { GraphNode } from '@/api'
import { MathText } from '@/components/MathText'
import { parseArticleLink } from '@/lib/articleLinks'
import { cn, isElement } from '@/lib/utils'
import { BUILTIN_ARTICLES, FORMULAS, FORMULA_FILTERS, filterFormulas, isTabLocked } from '@/lib/tutorModel'
import type {
  ArticleRef,
  FormulaFilter,
  ReferenceTab,
  TutorAction,
  TutorArticle,
  TutorState,
} from '@/lib/tutorModel'
import type { GraphArticleLoad, SideLayout } from './useTutorWorkspace'

const TABS: Array<{ tab: ReferenceTab; label: string; railLabel: string }> = [
  { tab: 'toolkit', label: 'Unit Toolkit', railLabel: 'Toolkit' },
  { tab: 'articles', label: 'Articles', railLabel: 'Articles' },
]

// The reference sidebar (Unit Toolkit and Articles) with its resize handle, or the
// 40px rail that replaces it when collapsed. Both tabs share one width, so switching
// tabs never moves the chat or the experiment.
export function ReferenceSidebar({
  state,
  dispatch,
  side,
  graphArticle,
  nodes,
}: {
  state: TutorState
  dispatch: Dispatch<TutorAction>
  side: SideLayout
  graphArticle: GraphArticleLoad | null
  nodes: Array<GraphNode>
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const articleKey = state.article.kind === 'builtin' ? state.article.id : state.article.title
  useEffect(() => {
    bodyRef.current?.scrollTo(0, 0)
  }, [state.tab, articleKey])

  if (!state.sideOpen) {
    return (
      <nav
        aria-label="Reference rail"
        className="flex w-10 flex-none flex-col items-center gap-1 border-l border-sidebar-border bg-sidebar py-2"
      >
        {TABS.map(({ tab, label, railLabel }) => {
          const locked = isTabLocked(state.lock, tab)
          return (
            <button
              key={tab}
              type="button"
              onClick={() => dispatch({ type: 'setSideOpen', open: true, tab })}
              aria-label={`Open ${label}${locked ? ' (locked)' : ''}`}
              title={`${label}${locked ? ' · locked' : ''}`}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-2.5 text-xs font-medium text-muted-foreground [writing-mode:vertical-rl] hover:bg-muted hover:text-foreground"
            >
              {tab === 'toolkit' ? <SigmaIcon className="size-3.5" /> : <FileTextIcon className="size-3.5" />}
              <span>{railLabel}</span>
              {locked && <LockIcon className="size-[11px]" />}
            </button>
          )
        })}
      </nav>
    )
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') { return }
    e.preventDefault()
    const next: ReferenceTab = state.tab === 'toolkit' ? 'articles' : 'toolkit'
    dispatch({ type: 'selectTab', tab: next })
    document.getElementById(`tutor-tab-${next}`)?.focus()
  }

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize reference sidebar"
        aria-valuenow={side.width}
        tabIndex={0}
        onPointerDown={side.startDrag}
        onKeyDown={side.onHandleKeyDown}
        className="group relative z-[2] -mr-1 -ml-[3px] w-[7px] flex-none cursor-col-resize touch-none outline-none"
      >
        <span className="pointer-events-none absolute inset-y-0 left-[3px] w-px bg-sidebar-border transition-all group-hover:left-[2.5px] group-hover:w-0.5 group-hover:bg-blue-500 group-focus-visible:left-[2.5px] group-focus-visible:w-0.5 group-focus-visible:bg-blue-500" />
      </div>
      <aside
        aria-label="Reference"
        className={cn(
          'flex max-w-[calc(100%-360px)] min-w-0 flex-none flex-col bg-sidebar',
          side.collapsing && 'opacity-45',
        )}
        style={{ width: side.width }}
      >
        <div className="flex items-center gap-1.5 border-b border-sidebar-border pt-2 pr-2 pl-3">
          <div role="tablist" aria-label="Reference" onKeyDown={handleTabKeyDown} className="flex min-w-0 flex-1 gap-0.5">
            {TABS.map(({ tab, label }) => {
              const selected = tab === state.tab
              const locked = isTabLocked(state.lock, tab)
              return (
                <button
                  key={tab}
                  id={`tutor-tab-${tab}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="tutor-reference-panel"
                  aria-description={locked ? 'Locked' : undefined}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => dispatch({ type: 'selectTab', tab })}
                  className={cn(
                    'relative inline-flex items-center gap-[5px] px-2.5 pt-[7px] pb-[9px] font-medium whitespace-nowrap text-muted-foreground hover:text-foreground',
                    selected &&
                      'text-foreground after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-sm after:bg-foreground',
                  )}
                >
                  {label}
                  {locked && <LockIcon className="size-3" />}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'setSideOpen', open: false })}
            aria-label="Close reference (D)"
            title="Close (D)"
            className="grid size-[30px] place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-[17px]" />
          </button>
        </div>
        <div
          ref={bodyRef}
          id="tutor-reference-panel"
          role="tabpanel"
          aria-labelledby={`tutor-tab-${state.tab}`}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
        >
          {isTabLocked(state.lock, state.tab) ? (
            <LockedPanel />
          ) : state.tab === 'toolkit' ? (
            <Toolkit filter={state.formulaFilter} query={state.formulaQuery} dispatch={dispatch} />
          ) : (
            <Articles article={state.article} graphArticle={graphArticle} nodes={nodes} dispatch={dispatch} />
          )}
        </div>
      </aside>
    </>
  )
}

function LockedPanel() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="max-w-60">
        <div className="mx-auto mb-2.5 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
          <LockIcon className="size-[18px]" />
        </div>
        <h3 className="mb-1 text-sm font-semibold">Locked for this check</h3>
        <p className="text-[13px] text-muted-foreground">
          Recall it from memory while this reference is locked.
        </p>
      </div>
    </div>
  )
}

function Toolkit({ filter, query, dispatch }: { filter: FormulaFilter; query: string; dispatch: Dispatch<TutorAction> }) {
  const formulas = filterFormulas(FORMULAS, filter, query)
  return (
    <>
      <div className="sticky top-0 z-[1] bg-sidebar px-3 pt-3 pb-2">
        <label className="relative block">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-[9px] size-3.5 -translate-y-1/2 text-muted-foreground" />
          <span className="sr-only">Search formulas</span>
          <input
            type="search"
            placeholder="Search formulas"
            value={query}
            onChange={(e) => dispatch({ type: 'setFormulaQuery', query: e.target.value })}
            className="h-8 w-full rounded-lg border border-input bg-background pr-2.5 pl-[30px] outline-none focus:border-blue-500 focus:ring-3 focus:ring-blue-500/20"
          />
        </label>
        <div role="group" aria-label="Filter" className="mt-2 flex flex-wrap gap-1">
          {FORMULA_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={f === filter}
              onClick={() => dispatch({ type: 'setFormulaFilter', filter: f })}
              className={cn(
                'rounded-full border px-[9px] py-px text-xs text-muted-foreground',
                f === filter && 'border-foreground bg-foreground text-background',
              )}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      <ul className="grid list-none gap-2 px-3 pb-4">
        {formulas.length > 0 ? (
          formulas.map((f) => (
            <li key={f.id} className="rounded-lg border bg-card px-3 py-2.5">
              <header className="flex items-baseline justify-between gap-2">
                <h3 className="text-[13px] font-semibold">{f.name}</h3>
                <span className="text-[11px] whitespace-nowrap text-muted-foreground">{f.group}</span>
              </header>
              <div className="mt-1.5 mb-1 text-[15px] leading-[1.9]">
                <MathText text={f.equation} />
                {f.alternate && (
                  <span className="ml-4 whitespace-nowrap text-muted-foreground">
                    <MathText text={f.alternate} />
                  </span>
                )}
              </div>
              <p className="text-[12.5px] text-muted-foreground">
                <MathText text={f.note} />
              </p>
            </li>
          ))
        ) : (
          <li className="px-4 py-6 text-center text-[13px] text-muted-foreground">No formula matches “{query}”.</li>
        )}
      </ul>
    </>
  )
}

// The built-in Branch A source passages, plus the Wikipedia article of any Concept Node
// in the graph that has one.
function Articles({
  article,
  graphArticle,
  nodes,
  dispatch,
}: {
  article: ArticleRef
  graphArticle: GraphArticleLoad | null
  nodes: Array<GraphNode>
  dispatch: Dispatch<TutorAction>
}) {
  const builtin = article.kind === 'builtin' ? (BUILTIN_ARTICLES.find((a) => a.id === article.id) ?? null) : null
  const graphTitles = [...new Set(nodes.flatMap((n) => (n.articleTitle ? [n.articleTitle] : [])))].sort((a, b) =>
    a.localeCompare(b),
  )
  const openTitle = article.kind === 'wikipedia' ? article.title : ''
  const titleOptions = openTitle && !graphTitles.includes(openTitle) ? [openTitle, ...graphTitles] : graphTitles

  return (
    <>
      <div
        role="group"
        aria-label="Article"
        className="sticky top-0 z-[1] flex flex-wrap items-center gap-1 bg-sidebar px-3 pt-3 pb-1"
      >
        {BUILTIN_ARTICLES.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={builtin?.id === a.id}
            onClick={() => dispatch({ type: 'openArticle', article: { kind: 'builtin', id: a.id } })}
            className={cn(
              'rounded-md border px-[9px] py-0.5 text-xs text-muted-foreground',
              builtin?.id === a.id && 'border-foreground text-foreground',
            )}
          >
            {a.title}
          </button>
        ))}
        {titleOptions.length > 0 && (
          <select
            aria-label="Article from your graph"
            value={openTitle}
            onChange={(e) => {
              if (e.target.value) {
                dispatch({ type: 'openArticle', article: { kind: 'wikipedia', title: e.target.value } })
              }
            }}
            className={cn(
              'h-[22px] max-w-full min-w-0 rounded-md border bg-sidebar px-1.5 text-xs text-muted-foreground',
              openTitle && 'border-foreground text-foreground',
            )}
          >
            <option value="">From your graph…</option>
            {titleOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
      </div>
      {builtin ? (
        <BuiltinArticle article={builtin} />
      ) : (
        graphArticle && (
          <GraphArticle
            load={graphArticle}
            onOpenTitle={(title) => dispatch({ type: 'openArticle', article: { kind: 'wikipedia', title } })}
          />
        )
      )}
    </>
  )
}

function BuiltinArticle({ article }: { article: TutorArticle }) {
  return (
    <article className="px-4 pt-2 pb-6 font-serif text-[15px] leading-[1.62]">
      <p className="mb-0.5 font-sans text-[11.5px] text-muted-foreground">Wikipedia · source passage</p>
      <h2 className="mb-2.5 border-b pb-1.5 text-xl font-semibold">{article.title}</h2>
      {article.blocks.map((block, i) =>
        block.kind === 'heading' ? (
          <h3 key={i} className="mt-4 mb-1 font-sans text-[15.5px] font-semibold">
            {block.text}
          </h3>
        ) : (
          <p key={i} className="mb-2.5">
            {block.spans.map((span, j) =>
              span.highlight ? (
                <mark
                  key={j}
                  className="rounded-[3px] bg-amber-200/70 px-0.5 py-px text-inherit [box-decoration-break:clone] dark:bg-amber-500/25"
                >
                  <MathText text={span.text} />
                </mark>
              ) : (
                <MathText key={j} text={span.text} />
              ),
            )}
          </p>
        ),
      )}
    </article>
  )
}

function GraphArticle({ load, onOpenTitle }: { load: GraphArticleLoad; onOpenTitle: (title: string) => void }) {
  const articleRef = useRef<HTMLElement>(null)
  // The `#fragment` of a wiki link to another article, scrolled to once that article renders.
  const pendingFragment = useRef<{ title: string; id: string } | null>(null)

  useEffect(() => {
    const pending = pendingFragment.current
    if (load.status === 'loading' || pending?.title !== load.title) { return }
    pendingFragment.current = null
    if (load.status === 'ready') { scrollToId(articleRef.current, pending.id) }
  }, [load])

  // Links stay in the sidebar: wiki links open that article here, external links open a tab.
  function handleClick(e: MouseEvent<HTMLDivElement>) {
    const link = isElement(e.target) ? e.target.closest('a') : null
    if (!link) { return }
    e.preventDefault()
    const target = parseArticleLink(link.getAttribute('href') ?? '')
    if (target?.kind === 'article') {
      pendingFragment.current = target.fragment ? { title: target.title, id: target.fragment } : null
      onOpenTitle(target.title)
    } else if (target?.kind === 'anchor') {
      scrollToId(articleRef.current, target.id)
    } else if (target?.kind === 'external') {
      window.open(target.url, '_blank', 'noopener')
    }
  }

  if (load.status === 'loading') {
    return <p className="px-4 py-6 text-[13px] text-muted-foreground">Loading {load.title}…</p>
  }
  if (load.status === 'error') {
    return (
      <p className="px-4 py-6 text-[13px] text-destructive">
        Could not load {load.title}: {load.message}
      </p>
    )
  }
  return (
    <article
      ref={articleRef}
      className="reader-article prose prose-sm max-w-none px-4 pt-2 pb-6 prose-neutral dark:prose-invert"
    >
      <p className="not-prose mb-0.5 text-[11.5px] text-muted-foreground">Wikipedia · from your graph</p>
      <h2 className="not-prose mb-2.5 border-b pb-1.5 font-serif text-xl font-semibold">{load.heading}</h2>
      <div onClick={handleClick} dangerouslySetInnerHTML={{ __html: load.html }} />
    </article>
  )
}

// `#` alone scrolls to the article's top.
function scrollToId(article: HTMLElement | null, id: string) {
  const target = id ? article?.querySelector(`[id="${CSS.escape(id)}"]`) : article
  target?.scrollIntoView()
}
