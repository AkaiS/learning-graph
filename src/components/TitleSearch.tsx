import { Loader2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { TitleSuggestion } from '@/api'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

interface Props {
  // Title of the article in the reader; shown when the box isn't being edited.
  currentTitle: string
  // True while the reader fetches currentTitle; shows a spinner in the box.
  loading?: boolean
  // Mobile Chrome-style pill appearance with 16px text to prevent iOS zoom on focus.
  pill?: boolean
  onOpen: (title: string) => void
}

// What the dropdown's status row says. 'searching' means an Enter press is
// waiting for suggestions; 'failed' means the last search request failed.
type Status = { kind: 'idle' } | { kind: 'searching' } | { kind: 'no-match' } | { kind: 'failed'; message: string }

// Search results already fetched in this page load, by lowercased query, so
// retyping a query shows its suggestions without another request.
const resultCache = new Map<string, Array<TitleSuggestion>>()
const cacheKey = (q: string) => q.replaceAll(/\s+/g, ' ').toLowerCase()

function isAbortError(error: unknown) {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

// Search box with Wikipedia title suggestions. Searching starts once the user
// types. Enter opens the highlighted suggestion, or else the first suggestion
// for the typed text. If those suggestions have not loaded yet, Enter waits for
// them; typing cancels the wait. If the search fails, Enter opens the typed
// text as an exact title.
export function TitleSearch({ currentTitle, loading = false, pill = false, onOpen }: Props) {
  const [query, setQuery] = useState(currentTitle)
  const [editing, setEditing] = useState(false)
  // True once the user has typed since focusing the box. Focus alone does not search.
  const [typed, setTyped] = useState(false)
  const [suggestions, setSuggestions] = useState<Array<TitleSuggestion>>([])
  // The trimmed query that `suggestions` answers.
  const [suggestionsFor, setSuggestionsFor] = useState('')
  const [highlight, setHighlight] = useState(-1)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const inputRef = useRef<HTMLInputElement>(null)
  // The one searchTitles request in flight, so Enter can wait on it instead of starting another.
  const searchRef = useRef<{ q: string; promise: Promise<Array<TitleSuggestion>>; controller: AbortController } | null>(
    null,
  )
  // Counts Enter presses and query changes. A waiting Enter acts only if no newer one happened.
  const enterSeq = useRef(0)

  // Outside editing, the box shows the current title: reset the query when either
  // changes (adjusting state during render).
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

  useEffect(() => {
    enterSeq.current++
    // oxlint-disable-next-line react/set-state-in-effect -- this effect owns the debounced search; its status and suggestion resets belong with it, and moving them into onChange, onFocus, onBlur and close() risks missing one
    setStatus({ kind: 'idle' })
    const q = query.trim()
    if (!editing || !typed || !q) {
      setSuggestions([])
      setSuggestionsFor('')
      return
    }
    if (resultCache.has(cacheKey(q))) {
      void search(q)
      return
    }
    const timer = setTimeout(() => void search(q), 150)
    return () => {
      clearTimeout(timer)
      searchRef.current?.controller.abort()
      searchRef.current = null
    }
    // search() reads only refs, module state and state setters.
  }, [query, editing, typed])

  function open(title: string) {
    if (!title.trim()) { return }
    onOpen(title)
    close()
  }

  function close() {
    setEditing(false)
    setTyped(false)
    setSuggestions([])
    inputRef.current?.blur()
  }

  function enter() {
    const q = query.trim()
    if (!q) { return }
    // Enter without typing leaves the current article open.
    if (!typed) { return close() }
    const highlighted = suggestions[highlight]
    if (highlighted) { return open(highlighted.title) }
    if (suggestionsFor === q) {
      if (suggestions[0]) { open(suggestions[0].title) }
      else { setStatus({ kind: 'no-match' }) }
      return
    }
    setStatus({ kind: 'searching' })
    const seq = ++enterSeq.current
    search(q)
      .then((rows) => {
        // Typing or blurring since this Enter cancels it.
        if (enterSeq.current !== seq) { return }
        if (rows[0]) { open(rows[0].title) }
        else { setStatus({ kind: 'no-match' }) }
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || enterSeq.current !== seq) { return }
        // Search is unavailable (for example, Wikipedia rate-limited it). Try the typed text as a title.
        open(q)
      })
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault()
      setHighlight((h) => (h + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault()
      setHighlight((h) => (h <= 0 ? suggestions.length - 1 : h - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      enter()
    } else if (e.key === 'Escape') {
      close()
    }
  }

  const statusText =
    status.kind === 'searching'
      ? 'Searching…'
      : status.kind === 'no-match'
        ? `No Wikipedia article matches “${query.trim()}”`
        : status.kind === 'failed'
          ? `${status.message} Press Enter to open “${query.trim()}” as a title.`
          : null
  const showList = editing && (suggestions.length > 0 || statusText !== null)

  return (
    <div className="relative flex-1">
      <Input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setEditing(true)
          setTyped(true)
          setQuery(e.target.value)
        }}
        onFocus={(e) => {
          setEditing(true)
          e.target.select()
        }}
        onBlur={() => {
          setEditing(false)
          setTyped(false)
          setSuggestions([])
        }}
        onKeyDown={onKeyDown}
        placeholder="Search Wikipedia"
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
          {status.kind !== 'no-match' &&
            suggestions.map((s, i) => (
              <li
                key={s.title}
                role="option"
                aria-selected={i === highlight}
                className={cn('cursor-pointer px-3 py-1.5 text-sm', i === highlight && 'bg-accent')}
                onMouseEnter={() => setHighlight(i)}
                // pointerdown, not click: the input's blur would close the list first.
                onPointerDown={(e) => {
                  e.preventDefault()
                  open(s.title)
                }}
              >
                <div>{s.title}</div>
                {s.description && <div className="text-xs text-muted-foreground">{s.description}</div>}
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}
