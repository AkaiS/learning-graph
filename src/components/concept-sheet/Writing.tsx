import { ArrowUpIcon, ChevronDownIcon, ChevronLeftIcon, ChevronUpIcon, Loader2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { EntryKind, GraphNode } from '@/api'
import { VERDICTS, useChecks } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { EntryList } from '@/components/EntryList'
import type { useNodeEntries } from '@/hooks/useNodeEntries'
import { clearDraft, conceptDraftKey, loadDraft, saveDraft } from '@/lib/persistence'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const KINDS: Array<{ kind: EntryKind; label: string; placeholder: (term: string) => string }> = [
  { kind: 'notes', label: 'Notes', placeholder: (term) => `Write what you understand about ${term}…` },
  { kind: 'questions', label: 'Questions', placeholder: (term) => `Ask a question about ${term}…` },
]

export function Writing({
  node,
  kind,
  onKind,
  expanded,
  onExpand,
  onBack,
  onOpenPassage,
  entries,
  error,
  listRef,
  save,
  remove,
  checkNote,
  answerQuestion,
}: {
  node: GraphNode
  kind: EntryKind
  onKind: (kind: EntryKind) => void
  expanded: boolean
  onExpand: (expanded: boolean) => void
  onBack: () => void
  onOpenPassage: (target: PassageTarget) => void
} & ReturnType<typeof useNodeEntries>) {
  const draftKey = conceptDraftKey(node.id, kind)
  const [drafts, setDrafts] = useState(() => ({
    notes: loadDraft(conceptDraftKey(node.id, 'notes')),
    questions: loadDraft(conceptDraftKey(node.id, 'questions')),
  }))
  const draft = drafts[kind]
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const checks = useChecks()
  const items = entries[kind]
  const latest = items.at(-1)
  const label = kind === 'notes' ? 'note' : 'question'

  useEffect(() => {
    if (draft.trim()) { saveDraft(draftKey, draft) } else { clearDraft(draftKey) }
  }, [draftKey, draft])

  // Focus once on entering writing. Switching Notes / Questions leaves focus alone, so the
  // keyboard (and the bottom bar hidden for it) doesn't change under the tap.
  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) { return }
    el.style.height = 'auto'
    el.style.height = `${Math.min(160, Math.max(64, el.scrollHeight))}px`
  }, [draft])

  async function submit() {
    if (!draft.trim() || saving) { return }
    setSaving(true)
    try {
      if (await save(kind, draft.trim())) { setDrafts((d) => ({ ...d, [kind]: '' })) }
    } finally {
      setSaving(false)
    }
  }

  const latestStatus = latest
    ? checks.busy.has(latest.id)
      ? { text: kind === 'notes' ? 'Checking…' : 'Answering…', className: 'text-muted-foreground' }
      : kind === 'notes' && latest.judgment
        ? { text: VERDICTS[latest.judgment.verdict].label, className: VERDICTS[latest.judgment.verdict].className }
        : kind === 'questions' && latest.answer
          ? { text: 'Answered', className: 'bg-muted text-foreground' }
          : null
    : null

  return (
    <>
      <div className="flex items-center gap-1 px-1.5 pb-1.5">
        <Button size="icon" variant="ghost" className="size-9 shrink-0" onClick={onBack} aria-label="Back to concept">
          <ChevronLeftIcon />
        </Button>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{node.term}</p>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => onExpand(!expanded)}
            aria-expanded={expanded}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {expanded ? `Hide ${label}s` : items.length === 1 ? `1 ${label}` : `All ${items.length} ${label}s`}
            {expanded ? <ChevronDownIcon className="size-3.5" /> : <ChevronUpIcon className="size-3.5" />}
          </button>
        )}
      </div>

      {expanded ? (
        <EntryList
          ref={listRef}
          kind={kind}
          items={items}
          empty={`No ${label}s yet.`}
          hidden={false}
          busy={checks.busy}
          errors={checks.errors}
          onOpenPassage={onOpenPassage}
          onCheck={checkNote}
          onAnswer={answerQuestion}
          onRemove={(id) => void remove(kind, id)}
        />
      ) : latest ? (
        <button
          type="button"
          onClick={() => onExpand(true)}
          className="mx-3 flex items-start gap-2 rounded-md border px-2.5 py-2 text-left text-sm hover:bg-muted/50"
        >
          <span className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">
            <MathText text={latest.text} />
          </span>
          {latestStatus && (
            <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs font-medium', latestStatus.className)}>
              {latestStatus.text}
            </span>
          )}
        </button>
      ) : null}

      {error && <p className="px-3 pt-1 text-xs text-destructive">{error}</p>}

      <div className="flex justify-end px-3 pt-2" role="tablist" aria-label="Entry kind">
        <div className="inline-flex rounded-full bg-muted p-0.5">
          {KINDS.map((k) => (
            <button
              type="button"
              key={k.kind}
              role="tab"
              aria-selected={kind === k.kind}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => onKind(k.kind)}
              className={cn(
                'min-h-7 rounded-full px-3 text-xs',
                kind === k.kind ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground',
              )}
            >
              {k.label} <span className="opacity-60">{entries[k.kind].length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-end gap-1.5 p-1.5 pl-3">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => {
            const value = e.target.value
            setDrafts((d) => ({ ...d, [kind]: value }))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape') {
              onBack()
            }
          }}
          placeholder={KINDS.find((k) => k.kind === kind)?.placeholder(node.term)}
          className="min-w-0 flex-1 resize-none rounded-2xl border border-input bg-background px-3.5 py-2.5 text-base leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring"
        />
        <button
          type="button"
          disabled={!draft.trim() || saving}
          onClick={() => void submit()}
          aria-label={kind === 'notes' ? 'Save note' : 'Save question'}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-35"
        >
          {saving ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowUpIcon className="size-5" />}
        </button>
      </div>
    </>
  )
}
