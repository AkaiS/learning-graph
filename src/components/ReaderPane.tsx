import { ArrowLeftIcon, ArrowRightIcon, CircleDotIcon, ExternalLinkIcon, LinkIcon, PlusIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Article, type GraphNode, type SourceAnchor } from '@/api'
import { TitleSearch } from '@/components/TitleSearch'
import { Button } from '@/components/ui/button'
import { cleanArticle } from '@/lib/cleanArticle'

const LAST_ARTICLE_KEY = 'lg:lastArticle'

interface Props {
  // Bumped by the parent to load an article (e.g. "open source" on an explanation).
  openRequest: { title: string; nonce: number } | null
  nodes: GraphNode[]
  onAddNode: (term: string, select: boolean, articleTitle?: string | null) => void
  onSelectNode: (id: string) => void
  onAttach: (anchor: SourceAnchor) => void
  onArticleChange: (title: string | null) => void
}

interface HistoryEntry {
  title: string
  scrollTop: number
}

type Navigation =
  | { kind: 'push'; fragment?: string }
  | { kind: 'replace' }
  | { kind: 'jump'; index: number }

interface SelectionState {
  text: string
  sectionTitle: string
  top: number
  left: number
}

export function ReaderPane({ openRequest, nodes, onAddNode, onSelectNode, onAttach, onArticleChange }: Props) {
  const [article, setArticle] = useState<Article | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [index, setIndex] = useState(-1)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  async function load(title: string, nav: Navigation) {
    if (!title.trim()) return
    // Remember where we were in the current article before leaving it.
    const scrollTop = scrollRef.current?.scrollTop ?? 0
    setLoading(true)
    setError(null)
    setSelection(null)
    try {
      const a = await api.getArticle(title)
      setArticle(a)
      const entries = history.map((h, i) => (i === index ? { ...h, scrollTop } : h))
      let restoreTop = 0
      if (nav.kind === 'push') {
        const next = [...entries.slice(0, index + 1), { title: a.title, scrollTop: 0 }]
        setHistory(next)
        setIndex(next.length - 1)
      } else if (nav.kind === 'replace') {
        setHistory([{ title: a.title, scrollTop: 0 }])
        setIndex(0)
      } else {
        restoreTop = entries[nav.index]?.scrollTop ?? 0
        setHistory(entries)
        setIndex(nav.index)
      }
      try {
        localStorage.setItem(LAST_ARTICLE_KEY, a.title)
      } catch {
        /* storage unavailable */
      }
      const fragment = nav.kind === 'push' ? nav.fragment : undefined
      requestAnimationFrame(() => {
        const target = fragment ? document.getElementById(fragment) : null
        if (target) target.scrollIntoView()
        else scrollRef.current?.scrollTo(0, restoreTop)
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  function go(delta: number) {
    const target = index + delta
    if (history[target]) void load(history[target].title, { kind: 'jump', index: target })
  }

  useEffect(() => {
    let last: string | null = null
    try {
      last = localStorage.getItem(LAST_ARTICLE_KEY)
    } catch {
      /* storage unavailable */
    }
    if (last) void load(last, { kind: 'replace' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (openRequest) void load(openRequest.title, { kind: 'push' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest])

  useEffect(() => onArticleChange(article?.title ?? null), [article?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  const html = useMemo(() => (article ? cleanArticle(article.html) : ''), [article])

  // A node linked to the open article, or named like it, if the graph has one.
  const articleNode = article
    ? (nodes.find((n) => n.articleTitle === article.title) ??
      nodes.find((n) => !n.articleTitle && n.term.trim().toLowerCase() === article.title.toLowerCase()))
    : undefined

  // Wikipedia links are relative ("./Ohm's_law#History"). Load them in the reader.
  function handleClick(e: React.MouseEvent) {
    const link = (e.target as HTMLElement).closest('a')
    if (!link) return
    const href = link.getAttribute('href') ?? ''
    e.preventDefault()
    if (href.startsWith('./')) {
      const [path, fragment] = href.slice(2).split('#')
      const title = decodeURIComponent(path).replace(/_/g, ' ')
      if (article && title === article.title) {
        if (fragment) document.getElementById(fragment)?.scrollIntoView({ behavior: 'smooth' })
      } else {
        void load(title, { kind: 'push', fragment })
      }
    } else if (href.startsWith('#')) {
      document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' })
    } else if (href) {
      window.open(href.startsWith('//') ? `https:${href}` : href, '_blank', 'noopener')
    }
  }

  function handleMouseUp() {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    if (!sel || !text || sel.rangeCount === 0 || !contentRef.current || !scrollRef.current) {
      setSelection(null)
      return
    }
    const range = sel.getRangeAt(0)
    if (!contentRef.current.contains(range.commonAncestorContainer)) return
    const rect = range.getBoundingClientRect()
    const box = scrollRef.current.getBoundingClientRect()
    setSelection({
      text,
      sectionTitle: sectionTitleFor(range.startContainer),
      // Above the selection, or below it when there is no room above.
      top:
        rect.top - box.top < 48
          ? rect.bottom - box.top + scrollRef.current.scrollTop + 4
          : rect.top - box.top + scrollRef.current.scrollTop - 44,
      left: Math.max(8, rect.left - box.left),
    })
  }

  function clearSelection() {
    window.getSelection()?.removeAllRanges()
    setSelection(null)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b p-2">
        <Button variant="ghost" size="icon" disabled={index <= 0 || loading} onClick={() => go(-1)} title="Back">
          <ArrowLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={index >= history.length - 1 || loading}
          onClick={() => go(1)}
          title="Forward"
        >
          <ArrowRightIcon />
        </Button>
        <TitleSearch currentTitle={article?.title ?? ''} onOpen={(t) => void load(t, { kind: 'push' })} />
        {article &&
          (articleNode ? (
            <Button variant="outline" size="sm" onClick={() => onSelectNode(articleNode.id)} title="Select this node">
              <CircleDotIcon /> In graph
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onAddNode(article.title, true, article.title)}
              title={`Add "${article.title}" as a node`}
            >
              <PlusIcon /> Node
            </Button>
          ))}
        {article && (
          <Button variant="ghost" size="icon" asChild title="Open on Wikipedia">
            <a href={article.canonicalUrl} target="_blank" rel="noopener">
              <ExternalLinkIcon />
            </a>
          </Button>
        )}
      </div>
      {loading && <div className="h-0.5 animate-pulse bg-primary/40" />}

      <div ref={scrollRef} className="relative flex-1 overflow-y-auto" onMouseDown={() => setSelection(null)}>
        {error && <p className="p-4 text-sm text-destructive">{error}</p>}
        {!article && !error && (
          <p className="p-4 text-sm text-muted-foreground">Search for a Wikipedia article to start reading.</p>
        )}
        {article && (
          <article className="reader-article prose prose-neutral mx-auto max-w-[72ch] px-6 py-4 dark:prose-invert">
            <h1>{article.title}</h1>
            <div
              ref={contentRef}
              onClick={handleClick}
              onMouseUp={handleMouseUp}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </article>
        )}

        {selection && article && (
          <div
            className="absolute z-10 flex gap-1 rounded-md border bg-popover p-1 shadow-md"
            style={{ top: selection.top, left: selection.left }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <Button
              size="sm"
              variant="ghost"
              disabled={selection.text.length > 80}
              title={selection.text.length > 80 ? 'Select a shorter phrase to add it as a node' : undefined}
              onClick={() => {
                onAddNode(selection.text, false)
                clearSelection()
              }}
            >
              <PlusIcon /> Add as node
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onAttach({
                  articleTitle: article.title,
                  sectionTitle: selection.sectionTitle,
                  quote: selection.text,
                })
                clearSelection()
              }}
            >
              <LinkIcon /> Attach to explanation
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

// Parsoid wraps each section in <section> whose first heading is the section title.
function sectionTitleFor(node: Node): string {
  const el = node instanceof Element ? node : node.parentElement
  const section = el?.closest('section')
  const heading = section?.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')
  return heading?.textContent?.trim() || 'Introduction'
}
