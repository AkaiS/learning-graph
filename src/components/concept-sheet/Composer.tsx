import { ArrowUpIcon, ChevronDownIcon, CircleHelpIcon, Loader2Icon, PencilLineIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { EntryKind, GraphNode } from '@/api'
import type { useNodeEntries } from '@/hooks/useNodeEntries'
import { clearDraft, conceptDraftKey, loadDraft, saveDraft } from '@/lib/persistence'

type Entries = ReturnType<typeof useNodeEntries>

// Text box with the Note/Question switch folded in as its leading button.
export function Composer({
  node,
  kind,
  onKind,
  onSaved,
  nodeEntries,
}: {
  node: GraphNode
  kind: EntryKind
  onKind: (kind: EntryKind) => void
  onSaved: (kind: EntryKind) => void
  nodeEntries: Entries
}) {
  const [drafts, setDrafts] = useState(() => ({
    notes: loadDraft(conceptDraftKey(node.id, 'notes')),
    questions: loadDraft(conceptDraftKey(node.id, 'questions')),
  }))
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const draft = drafts[kind]
  const draftKey = conceptDraftKey(node.id, kind)

  useEffect(() => {
    if (draft.trim()) { saveDraft(draftKey, draft) } else { clearDraft(draftKey) }
  }, [draftKey, draft])

  useEffect(() => {
    const el = ref.current
    if (!el) { return }
    el.style.height = 'auto'
    el.style.height = `${Math.min(140, Math.max(44, el.scrollHeight))}px`
  }, [draft])

  async function submit() {
    if (!draft.trim() || saving) { return }
    setSaving(true)
    try {
      if (await nodeEntries.save(kind, draft.trim())) {
        setDrafts((d) => ({ ...d, [kind]: '' }))
        onSaved(kind)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="border-t bg-card">
      {nodeEntries.error && <p className="px-3 pt-2 text-sm text-destructive">{nodeEntries.error}</p>}
      <div className="flex items-end gap-1.5 p-2">
        <button
          type="button"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onKind(kind === 'notes' ? 'questions' : 'notes')}
          aria-label={kind === 'notes' ? 'Writing a note. Switch to a question' : 'Asking a question. Switch to a note'}
          className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border bg-background px-3 text-sm font-medium"
        >
          {kind === 'notes' ? <PencilLineIcon className="size-4" /> : <CircleHelpIcon className="size-4" />}
          {kind === 'notes' ? 'Note' : 'Ask'}
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </button>
        <textarea
          ref={ref}
          rows={1}
          value={draft}
          onChange={(e) => {
            const value = e.target.value
            setDrafts((d) => ({ ...d, [kind]: value }))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder={kind === 'notes' ? 'Write a note…' : 'Ask a question…'}
          className="min-w-0 flex-1 resize-none rounded-3xl border border-input bg-background px-4 py-2.5 text-base leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring"
        />
        <button
          type="button"
          disabled={!draft.trim() || saving}
          onClick={() => void submit()}
          aria-label={kind === 'notes' ? 'Save note' : 'Ask question'}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-35"
        >
          {saving ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowUpIcon className="size-5" />}
        </button>
      </div>
    </div>
  )
}
