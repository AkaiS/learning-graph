import { BookOpenIcon, LoaderIcon, ScaleIcon } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import type { Judgment, SourcePassage, Verdict } from '@/api'
import { Button } from '@/components/ui/button'
import { MathText } from '@/components/MathText'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'
import { JUDGMENT_LABEL } from '../../shared/verdictLabels'

export interface PassageTarget {
  articleTitle: string
  quote: string
  paragraphId?: string
  webSourceId?: string
}

/** The colours of a verdict. The words are JUDGMENT_LABEL for a Note Judgment and ANSWER_LABEL for a Challenge answer. */
export const VERDICT_CLASS: Record<Verdict, string> = {
  correct: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200',
  partially_correct: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  incorrect: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  not_addressed: 'bg-muted text-muted-foreground',
}

export function JudgmentView({
  judgment,
  currentClaim,
  onOpenPassage,
}: {
  judgment: Judgment
  currentClaim: string
  onOpenPassage: (target: PassageTarget) => void
}) {
  const stale = judgment.claim !== currentClaim
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex items-center gap-2 text-xs">
        <span className={cn('rounded px-1.5 py-0.5 font-medium', VERDICT_CLASS[judgment.verdict])}>
          {JUDGMENT_LABEL[judgment.verdict]}
        </span>
        {stale && <span className="text-muted-foreground">Checked an earlier version of this text</span>}
      </div>
      {judgment.sourcePassages.map((p, i) => (
        <PassageQuote key={i} passage={p} onOpen={onOpenPassage} />
      ))}
    </div>
  )
}

export function PassageQuote({ passage, onOpen }: { passage: SourcePassage; onOpen: (t: PassageTarget) => void }) {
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

interface ChecksState {
  busy: Set<string>
  errors: Record<string, string>
}

let checksState: ChecksState = { busy: new Set(), errors: {} }
const checksListeners = new Set<() => void>()

function setChecks(update: (s: ChecksState) => ChecksState) {
  checksState = update(checksState)
  for (const listener of checksListeners) { listener() }
}

function subscribeChecks(listener: () => void) {
  checksListeners.add(listener)
  return () => {
    checksListeners.delete(listener)
  }
}

export async function runCheck<T = Judgment>(id: string, run: () => Promise<T>, onJudged: (j: T) => void) {
  if (checksState.busy.has(id)) { return }
  setChecks(({ busy, errors: { [id]: _old, ...errors } }) => ({ busy: new Set(busy).add(id), errors }))
  try {
    onJudged(await run())
  } catch (error) {
    setChecks((s) => ({ ...s, errors: { ...s.errors, [id]: errorMessage(error) } }))
  } finally {
    setChecks((s) => {
      const busy = new Set(s.busy)
      busy.delete(id)
      return { ...s, busy }
    })
  }
}

export function useChecks() {
  const { busy, errors } = useSyncExternalStore(subscribeChecks, () => checksState)
  return { busy, errors, check: runCheck }
}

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
