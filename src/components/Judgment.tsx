import { BookOpenIcon, LoaderIcon, ScaleIcon } from 'lucide-react'
import { useCallback, useState } from 'react'
import type { JudgedPassage, Judgment, Verdict } from '@/api'
import { Button } from '@/components/ui/button'
import { MathText } from '@/components/MathText'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

// A passage to show in the reader: open its article, scroll to it, highlight the quote.
export interface PassageTarget {
  articleTitle: string
  quote: string
  paragraphId?: string
}

export const VERDICTS: Record<Verdict, { label: string; className: string }> = {
  correct: { label: 'Correct', className: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200' },
  partially_correct: {
    label: 'Partially correct',
    className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  },
  incorrect: { label: 'Incorrect', className: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200' },
  not_addressed: { label: 'Source doesn’t cover this', className: 'bg-muted text-muted-foreground' },
}

// The verdict and the passages behind it. No reasons: the passages are the feedback.
export function JudgmentView({
  judgment,
  currentClaim,
  onOpenPassage,
}: {
  judgment: Judgment
  currentClaim: string
  onOpenPassage: (target: PassageTarget) => void
}) {
  const v = VERDICTS[judgment.verdict]
  const stale = judgment.claim !== currentClaim
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex items-center gap-2 text-xs">
        <span className={cn('rounded px-1.5 py-0.5 font-medium', v.className)}>{v.label}</span>
        {stale && <span className="text-muted-foreground">Checked an earlier version of this text</span>}
      </div>
      {judgment.passages.map((p, i) => (
        <PassageQuote key={i} passage={p} onOpen={onOpenPassage} />
      ))}
    </div>
  )
}

export function PassageQuote({ passage, onOpen }: { passage: JudgedPassage; onOpen: (t: PassageTarget) => void }) {
  return (
    <blockquote className="border-l-2 pl-2 text-xs text-muted-foreground">
      “<MathText text={passage.quote} />”
      <button
        type="button"
        className="mt-1 flex items-center gap-1 hover:text-foreground"
        onClick={() => onOpen(passage)}
        title="Show this passage in the reader"
      >
        <BookOpenIcon className="size-3" />
        {passage.articleTitle} › {passage.sectionTitle}
      </button>
    </blockquote>
  )
}

// Tracks which items have a judge call running, so a check started by saving
// and one started from the Check button show the same state.
export function useChecks() {
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const check = useCallback(async <T = Judgment,>(id: string, run: () => Promise<T>, onJudged: (j: T) => void) => {
    setBusy((b) => new Set(b).add(id))
    setErrors(({ [id]: _old, ...rest }) => rest)
    try {
      onJudged(await run())
    } catch (error) {
      setErrors((e) => ({ ...e, [id]: errorMessage(error) }))
    } finally {
      setBusy((b) => {
        const next = new Set(b)
        next.delete(id)
        return next
      })
    }
  }, [])
  return { busy, errors, check }
}

// Runs the judge. Takes ~5–15 seconds.
export function CheckButton({
  busy,
  error,
  onClick,
  disabled,
}: {
  busy: boolean
  error?: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        size="sm"
        variant="ghost"
        className="h-6 px-1.5 text-xs"
        disabled={busy || disabled}
        title="Check against the source articles"
        onClick={onClick}
      >
        {busy ? <LoaderIcon className="size-3 animate-spin" /> : <ScaleIcon className="size-3" />}
        {busy ? 'Checking…' : 'Check'}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  )
}
