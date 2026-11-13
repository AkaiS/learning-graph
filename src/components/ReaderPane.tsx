import DOMPurify from 'dompurify'
import { ExternalLinkIcon, LinkIcon, PlusIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Article, type SourceAnchor } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const LAST_ARTICLE_KEY = 'lg:lastArticle'

interface Props {
  // Bumped by the parent to load an article (e.g. "open source" on an explanation).
  openRequest: { title: string; nonce: number } | null
  onAddNode: (term: string) => void
  onAttach: (anchor: SourceAnchor) => void
}

interface SelectionState {
  text: string
  sectionTitle: string
  top: number
  left: number
}

export function ReaderPane({ openRequest, onAddNode, onAttach }: Props) {
  const [query, setQuery] = useState('')
  const [article, setArticle] = useState<Article | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [selection, setSelection] = useState<SelectionState | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  async function load(title: string, fragment?: string) {
    if (!title.trim()) return
    setLoading(true)
    setError(null)
    setSelection(null)
    try {
      const a = await api.getArticle(title)
      setArticle(a)
      setQuery(a.title)
      try {
        localStorage.setItem(LAST_ARTICLE_KEY, a.title)
      } catch {
        /* storage unavailable */
      }
      requestAnimationFrame(() => {
        const target = fragment ? document.getElementById(fragment) : null
        if (target) target.scrollIntoView()
        else scrollRef.current?.scrollTo(0, 0)
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let last: string | null = null
    try {
      last = localStorage.getItem(LAST_ARTICLE_KEY)
    } catch {
      /* storage unavailable */
    }
    if (last) void load(last)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (openRequest) void load(openRequest.title)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest])

  const html = useMemo(
    () =>
      article
        ? DOMPurify.sanitize(article.html, { FORBID_TAGS: ['style', 'link', 'meta', 'script'] })
        : '',
    [article],
  )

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
        void load(title, fragment)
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
      <form
        className="flex items-center gap-2 border-b p-2"
        onSubmit={(e) => {
          e.preventDefault()
          void load(query)
        }}
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Wikipedia article title, e.g. Voltage"
        />
        <Button type="submit" disabled={loading}>
          {loading ? 'Loading…' : 'Open'}
        </Button>
        {article && (
          <Button variant="ghost" size="icon" asChild title="Open on Wikipedia">
            <a href={article.canonicalUrl} target="_blank" rel="noopener">
              <ExternalLinkIcon />
            </a>
          </Button>
        )}
      </form>

      <div ref={scrollRef} className="relative flex-1 overflow-y-auto" onMouseDown={() => setSelection(null)}>
        {error && <p className="p-4 text-sm text-destructive">{error}</p>}
        {!article && !error && (
          <p className="p-4 text-sm text-muted-foreground">Open a Wikipedia article to start reading.</p>
        )}
        {article && (
          <article className="reader-article prose prose-sm max-w-none p-4 dark:prose-invert">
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
                onAddNode(selection.text)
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
