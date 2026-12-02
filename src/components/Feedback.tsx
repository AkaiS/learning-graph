import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import type { FeedbackContext, FeedbackIssue } from '@/api'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { errorMessage } from '../../shared/errorMessage'

// The header's Feedback button. It opens a box to describe an issue; Save issue stores
// the text with what the app shows (getContext) and closes the box. Nothing else in the
// app changes. The box also lists the issues saved so far.
export function FeedbackButton({ getContext }: { getContext: () => FeedbackContext }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [issues, setIssues] = useState<Array<FeedbackIssue> | null>(null)
  const [showList, setShowList] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) { return }
    api.listFeedback().then(setIssues, () => setIssues(null))
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !e.composedPath().includes(boxRef.current)) { setOpen(false) }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false) }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (!saved) { return }
    const t = setTimeout(() => setSaved(false), 2500)
    return () => clearTimeout(t)
  }, [saved])

  async function save() {
    if (!text.trim() || saving) { return }
    setSaving(true)
    try {
      await api.saveFeedback(text, getContext())
      setText('')
      setError(null)
      setOpen(false)
      setSaved(true)
    } catch (error_) {
      setError(errorMessage(error_))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div ref={boxRef} className="relative flex items-center gap-2">
      {saved && <span className="text-xs text-muted-foreground">Issue saved</span>}
      <Button variant="outline" size="xs" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Feedback
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-50 mt-1 flex w-[min(24rem,calc(100vw-1rem))] flex-col gap-2 rounded-md border bg-background p-3 shadow-lg">
          <Textarea
            autoFocus
            className="max-h-60 min-h-24 text-sm"
            placeholder="Describe the issue"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { void save() }
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setShowList((s) => !s)}
            >
              {showList ? 'Hide' : 'Show'} saved issues{issues ? ` (${issues.length})` : ''}
            </button>
            <Button size="xs" disabled={!text.trim() || saving} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save issue'}
            </Button>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          {showList && issues && (
            <ul className="max-h-64 overflow-y-auto border-t pt-2 text-xs">
              {issues.length === 0 && <li className="text-muted-foreground">No issues saved yet.</li>}
              {issues.map((i) => (
                <li key={i.id} className="border-b py-1.5 last:border-b-0">
                  <p className="whitespace-pre-wrap">{i.text}</p>
                  <p className="mt-0.5 text-muted-foreground">
                    {new Date(i.createdAt).toLocaleString()}
                    {i.nodeTerm && ` · ${i.nodeTerm}`}
                    {i.edgeLabel && ` · ${i.edgeLabel}`}
                    {i.readerTitle && ` · reader: ${i.readerTitle}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
