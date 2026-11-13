import { useEffect, useRef, useState } from 'react'
import { api, type TitleSuggestion } from '@/api'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

interface Props {
  // Title of the article in the reader; shown when the box isn't being edited.
  currentTitle: string
  onOpen: (title: string) => void
}

// Search box with Wikipedia title suggestions. Enter opens the highlighted
// suggestion, or the first one, or the typed text if there are none.
export function TitleSearch({ currentTitle, onOpen }: Props) {
  const [query, setQuery] = useState(currentTitle)
  const [editing, setEditing] = useState(false)
  const [suggestions, setSuggestions] = useState<TitleSuggestion[]>([])
  const [highlight, setHighlight] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) setQuery(currentTitle)
  }, [currentTitle, editing])

  useEffect(() => {
    const q = query.trim()
    if (!editing || !q) {
      setSuggestions([])
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api
        .searchTitles(q, controller.signal)
        .then((rows) => {
          setSuggestions(rows)
          setHighlight(-1)
        })
        .catch(() => {
          /* aborted or offline: keep the previous suggestions */
        })
    }, 150)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, editing])

  function open(title: string) {
    if (!title.trim()) return
    onOpen(title)
    setEditing(false)
    setSuggestions([])
    inputRef.current?.blur()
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
      open(suggestions[highlight]?.title ?? suggestions[0]?.title ?? query)
    } else if (e.key === 'Escape') {
      setEditing(false)
      setSuggestions([])
      inputRef.current?.blur()
    }
  }

  return (
    <div className="relative flex-1">
      <Input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setEditing(true)
          setQuery(e.target.value)
        }}
        onFocus={(e) => {
          setEditing(true)
          e.target.select()
        }}
        onBlur={() => {
          setEditing(false)
          setSuggestions([])
        }}
        onKeyDown={onKeyDown}
        placeholder="Search Wikipedia"
        role="combobox"
        aria-expanded={suggestions.length > 0}
        aria-autocomplete="list"
      />
      {editing && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute top-full right-0 left-0 z-20 mt-1 overflow-hidden rounded-md border bg-popover shadow-md"
        >
          {suggestions.map((s, i) => (
            <li
              key={s.title}
              role="option"
              aria-selected={i === highlight}
              className={cn('cursor-pointer px-3 py-1.5 text-sm', i === highlight && 'bg-accent')}
              onMouseEnter={() => setHighlight(i)}
              // mousedown, not click: the input's blur would close the list first.
              onMouseDown={(e) => {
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
