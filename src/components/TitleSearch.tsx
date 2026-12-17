import { BookOpenIcon, GlobeIcon, Loader2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { TitleSuggestion } from '@/api'
import { Input } from '@/components/ui/input'
import { useSourceSuggestions } from '@/hooks/useSourceSuggestions'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'
import { extractWikipediaTitle } from '../../shared/webUrl'

interface Props {
  currentTitle: string
  loading?: boolean
  // Mobile Chrome-style pill appearance with 16px text to prevent iOS zoom on focus.
  pill?: boolean
  onOpen: (title: string) => void
  // A pasted non-Wikipedia http(s) URL opens as an unsaved preview.
  onPreviewUrl?: (url: string) => void
  // A saved Web Source picked from the list.
  onOpenWebSource?: (id: string) => void
}

// One row of the list: a Wikipedia title (typed, or from a pasted Wikipedia URL), a pasted
// web URL to preview, or a saved Web Source.
type OptionAction = { kind: 'article'; title: string } | { kind: 'preview'; url: string } | { kind: 'source'; id: string }

interface Option {
  key: string
  label: string
  description: string | null
  action: OptionAction
}

const isHttpUrl = (q: string) => /^https?:\/\/\S+$/i.test(q)

type Status = { kind: 'idle' } | { kind: 'searching' } | { kind: 'no-match' } | { kind: 'failed'; message: string }

const resultCache = new Map<string, Array<TitleSuggestion>>()
const cacheKey = (q: string) => q.replaceAll(/\s+/g, ' ').toLowerCase()

function isAbortError(error: unknown) {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

export function TitleSearch({ currentTitle, loading = false, pill = false, onOpen, onPreviewUrl, onOpenWebSource }: Props) {
  const [query, setQuery] = useState(currentTitle)
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState(false)
  const [suggestions, setSuggestions] = useState<Array<TitleSuggestion>>([])
  const [suggestionsFor, setSuggestionsFor] = useState('')
  const [highlight, setHighlight] = useState(-1)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const inputRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<{ q: string; promise: Promise<Array<TitleSuggestion>>; controller: AbortController } | null>(
    null,
  )
  const enterSeq = useRef(0)

  const [synced, setSynced] = useState({ currentTitle, editing })
  if (synced.currentTitle !== currentTitle || synced.editing !== editing) {
    setSynced({ currentTitle, editing })
    if (!editing) { setQuery(currentTitle) }
  }

  function show(q: string, rows: Array<TitleSuggestion>) {
    setSuggestions(rows)
    setSuggestionsFor(q)
    setHighlight(-1)
  }

  function search(q: string): Promise<Array<TitleSuggestion>> {
    const cached = resultCache.get(cacheKey(q))
    if (cached) {
      show(q, cached)
      return Promise.resolve(cached)
    }
    if (searchRef.current?.q === q) { return searchRef.current.promise }
    searchRef.current?.controller.abort()
    const controller = new AbortController()
    const promise = api.searchTitles(q, controller.signal).then((rows) => {
      resultCache.set(cacheKey(q), rows)
      if (searchRef.current?.controller === controller) { show(q, rows) }
      return rows
    })
    promise.catch((error: unknown) => {
      if (isAbortError(error) || searchRef.current?.controller !== controller) { return }
      searchRef.current = null
      setStatus((s) => (s.kind === 'searching' ? s : { kind: 'failed', message: errorMessage(error) }))
    })
    searchRef.current = { q, promise, controller }
    return promise
  }

  function resetSearch() {
    enterSeq.current++
    setStatus({ kind: 'idle' })
  }

  function clearSuggestions() {
    setSuggestions([])
    setSuggestionsFor('')
  }

  function type(value: string) {
    setEditing(true)
    setTyped(true)
    setQuery(value)
    resetSearch()
    const q = value.trim()
    const cached = resultCache.get(cacheKey(q))
    if (!q || isHttpUrl(q)) { clearSuggestions() }
    else if (cached) { show(q, cached) }
  }

  useEffect(() => {
    const q = query.trim()
    if (!editing || !typed || !q || isHttpUrl(q) || resultCache.has(cacheKey(q))) { return }
    const timer = setTimeout(() => void search(q), 150)
    return () => {
      clearTimeout(timer)
      searchRef.current?.controller.abort()
      searchRef.current = null
    }
  }, [query, editing, typed])

  function open(title: string) {
    if (!title.trim()) { return }
    onOpen(title)
    close()
  }

  function stopEditing() {
    setEditing(false)
    setTyped(false)
    resetSearch()
    clearSuggestions()
  }

  function close() {
    stopEditing()
    inputRef.current?.blur()
  }

  function choose({ action }: Option) {
    if (action.kind === 'article') { return open(action.title) }
    if (action.kind === 'preview') { onPreviewUrl?.(action.url) }
    else { onOpenWebSource?.(action.id) }
    close()
  }

  function enter() {
    const q = query.trim()
    const highlighted = options[highlight]
    if (highlighted) { return choose(highlighted) }
    if (!q) { return }
    if (!typed) { return close() }
    if (urlOption) { return choose(urlOption) }
    if (suggestionsFor === q) {
      if (suggestions[0]) { open(suggestions[0].title) }
      else { setStatus({ kind: 'no-match' }) }
      return
    }
    setStatus({ kind: 'searching' })
    const seq = ++enterSeq.current
    search(q)
      .then((rows) => {
        if (enterSeq.current !== seq) { return }
        if (rows[0]) { open(rows[0].title) }
        else { setStatus({ kind: 'no-match' }) }
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || enterSeq.current !== seq) { return }
        open(q)
      })
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' && options.length) {
      e.preventDefault()
      setHighlight((h) => (h + 1) % options.length)
    } else if (e.key === 'ArrowUp' && options.length) {
      e.preventDefault()
      setHighlight((h) => (h <= 0 ? options.length - 1 : h - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      enter()
    } else if (e.key === 'Escape') {
      close()
    }
  }

  const q = query.trim()
  const urlQuery = typed && isHttpUrl(q) ? q : null
  const wikipediaFromUrl = urlQuery ? extractWikipediaTitle(urlQuery) : null
  const urlOption: Option | null = !urlQuery
    ? null
    : wikipediaFromUrl
      ? { key: 'url', label: `Open “${wikipediaFromUrl}”`, description: 'Wikipedia article', action: { kind: 'article', title: wikipediaFromUrl } }
      : onPreviewUrl
        ? { key: 'url', label: 'Preview web article', description: urlQuery, action: { kind: 'preview', url: urlQuery } }
        : null
  const savedSources = useSourceSuggestions(typed ? query : '', editing && !!onOpenWebSource)
  const options: Array<Option> = [
    ...(urlOption ? [urlOption] : []),
    ...(status.kind === 'no-match' || urlQuery
      ? []
      : suggestions.map((s): Option => ({ key: `w:${s.title}`, label: s.title, description: s.description, action: { kind: 'article', title: s.title } }))),
    ...savedSources.map((s): Option => ({ key: `s:${s.id}`, label: s.title, description: s.siteName ?? s.url, action: { kind: 'source', id: s.id } })),
  ]
  const firstSaved = options.findIndex((o) => o.action.kind === 'source')

  const statusText =
    status.kind === 'searching'
      ? 'Searching…'
      : status.kind === 'no-match'
        ? `No Wikipedia article matches “${query.trim()}”`
        : status.kind === 'failed'
          ? `${status.message} Press Enter to open “${query.trim()}” as a title.`
          : null
  const showList = editing && (options.length > 0 || statusText !== null)

  return (
    <div className="relative flex-1">
      <Input
        ref={inputRef}
        value={query}
        onChange={(e) => type(e.target.value)}
        onFocus={(e) => {
          setEditing(true)
          e.target.select()
        }}
        onBlur={stopEditing}
        onKeyDown={onKeyDown}
        placeholder={onPreviewUrl ? 'Search Wikipedia or paste a link' : 'Search Wikipedia'}
        role="combobox"
        aria-expanded={showList}
        aria-autocomplete="list"
        aria-busy={status.kind === 'searching' || loading}
        className={cn(
          pill && 'h-9 rounded-full bg-muted/60 px-3.5 text-base shadow-none',
          loading && !editing && 'pr-8 text-muted-foreground',
        )}
      />
      {loading && !editing && (
        <Loader2Icon
          className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
          aria-label="Loading article"
        />
      )}
      {showList && (
        <ul
          role="listbox"
          className="absolute top-full right-0 left-0 z-20 mt-1 overflow-hidden rounded-md border bg-popover shadow-md"
        >
          {statusText && (
            <li
              role="status"
              className={cn('px-3 py-1.5 text-sm text-muted-foreground', status.kind === 'failed' && 'text-destructive')}
            >
              {statusText}
            </li>
          )}
          {options.map((o, i) => [
            i === firstSaved && (
              <li key="saved-heading" role="presentation" className="border-t px-3 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
                Saved pages
              </li>
            ),
            <li
              key={o.key}
              role="option"
              aria-selected={i === highlight}
              className={cn('flex cursor-pointer items-start gap-2 px-3 py-1.5 text-sm', i === highlight && 'bg-accent')}
              onMouseEnter={() => setHighlight(i)}
              // pointerdown, not click: the input's blur would close the list first.
              onPointerDown={(e) => {
                e.preventDefault()
                choose(o)
              }}
            >
              {o.key === 'url' &&
                (o.action.kind === 'preview' ? <GlobeIcon className="mt-0.5 size-4 shrink-0" /> : <BookOpenIcon className="mt-0.5 size-4 shrink-0" />)}
              {o.action.kind === 'source' && <GlobeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
              <div className="min-w-0">
                <div className="truncate">{o.label}</div>
                {o.description && <div className="truncate text-xs text-muted-foreground">{o.description}</div>}
              </div>
            </li>,
          ])}
        </ul>
      )}
    </div>
  )
}
