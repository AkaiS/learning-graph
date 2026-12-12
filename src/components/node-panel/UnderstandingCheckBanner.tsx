import { BookOpenIcon, CheckCircle2Icon, LightbulbIcon, Loader2Icon, XIcon } from 'lucide-react'
import type { UnderstandingCheck } from '@/api'
import { VERDICTS } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function UnderstoodButton({
  understoodAt,
  hasNotes,
  checking,
  onCheck,
  onWithdraw,
  phone = false,
}: {
  understoodAt: string | null
  hasNotes: boolean
  checking: boolean
  onCheck: () => void
  onWithdraw: () => void
  // Phone ConceptSheet: full-width, 44px tall.
  phone?: boolean
}) {
  if (understoodAt) {
    return (
      <span
        className={cn(
          'flex items-center gap-1 rounded-md',
          phone ? 'min-h-11 w-full gap-1.5 py-1 pr-1 pl-3 text-sm' : 'py-0.5 pr-0.5 pl-1.5 text-xs',
          VERDICTS.correct.className,
        )}
        title={`Marked understood ${new Date(understoodAt).toLocaleDateString()}. Practice tests your understanding.`}
      >
        <CheckCircle2Icon className={phone ? 'size-4' : 'size-3.5'} />
        <span className={cn(phone && 'flex-1')}>Understood</span>
        <Button
          size="sm"
          variant="ghost"
          className={cn('hover:bg-green-200 dark:hover:bg-green-900', phone ? 'h-9 px-3 text-sm' : 'h-5 px-1 text-xs')}
          onClick={onWithdraw}
        >
          Withdraw
        </Button>
      </span>
    )
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn(
        'font-normal text-muted-foreground hover:text-foreground',
        phone ? 'h-11 w-full rounded-full text-sm' : 'h-6 px-2 text-xs',
      )}
      disabled={!hasNotes || checking}
      onClick={onCheck}
      title={
        !hasNotes
          ? 'Write a note first.'
          : 'Check whether your notes cover the Core Knowledge. Challenges unlock once marked understood.'
      }
    >
      {checking ? (
        <Loader2Icon className="size-3.5 animate-spin" />
      ) : (
        <CheckCircle2Icon className="size-3.5" />
      )}
      {checking ? 'Checking…' : 'Check understanding'}
    </Button>
  )
}

export function UnderstandingCheckBanner({
  checkError,
  understandingCheck,
  revealedHints,
  checking,
  onToggleHint,
  onOpenPassage,
  onMarkUnderstoodAnyway,
  onRecheck,
  onDismiss,
}: {
  checkError: string | null
  understandingCheck: UnderstandingCheck | null
  revealedHints: Set<string>
  checking: boolean
  onToggleHint: (sourceClaimId: string) => void
  onOpenPassage: (target: PassageTarget) => void
  onMarkUnderstoodAnyway: () => void
  onRecheck: () => void
  onDismiss: () => void
}) {
  if (!checkError && !(understandingCheck && understandingCheck.gaps.length > 0)) { return null }
  return (
    <div className="mt-1 space-y-1.5 text-xs text-muted-foreground">
      {checkError && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-destructive">
          <span className="flex-1">{checkError}</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs text-foreground" onClick={onMarkUnderstoodAnyway}>
            Mark understood anyway
          </Button>
        </div>
      )}
      {understandingCheck && understandingCheck.gaps.length > 0 && (
        <div className="space-y-1.5 rounded-md border bg-amber-50/70 p-2 text-foreground dark:bg-amber-950/30">
          <div className="flex items-start gap-2">
            <p className="flex-1 text-xs">
              <span className="font-medium">
                {understandingCheck.gaps.length === 1
                  ? '1 part of the article isn’t covered yet.'
                  : `${understandingCheck.gaps.length} parts of the article aren’t covered yet.`}
              </span>{' '}
              <span className="text-muted-foreground">
                Jump to a Source Passage to read it, or mark understood anyway.
              </span>
            </p>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={onDismiss}
              aria-label="Dismiss understanding check"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {understandingCheck.gaps.map((g, idx) => {
              const hintOpen = revealedHints.has(g.sourceClaimId)
              return (
                <div key={g.sourceClaimId} className="inline-flex items-center">
                  <Button
                    size="sm"
                    variant="outline"
                    className={cn(
                      'h-6 gap-1 bg-background px-2 text-xs font-normal',
                      g.status === 'partial' && g.hint && 'rounded-r-none border-r-0',
                    )}
                    onClick={() => onOpenPassage(g.sourcePassage)}
                    title={`Highlight this passage in ${g.sourcePassage.articleTitle} › ${g.sourcePassage.sectionTitle}`}
                  >
                    <BookOpenIcon className="size-3 text-muted-foreground" />
                    <span>
                      {idx + 1}. {g.sourcePassage.sectionTitle}
                    </span>
                    {g.status === 'partial' && (
                      <span className="text-[10px] text-muted-foreground">(partial)</span>
                    )}
                  </Button>
                  {g.status === 'partial' && g.hint && (
                    <Button
                      size="sm"
                      variant="outline"
                      className={cn(
                        'h-6 gap-1 rounded-l-none bg-background px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground',
                        hintOpen && 'bg-amber-100/80 text-foreground dark:bg-amber-900/40',
                      )}
                      onClick={() => onToggleHint(g.sourceClaimId)}
                      aria-expanded={hintOpen}
                      title={hintOpen ? 'Hide hint' : 'Show a non-spoiler hint for what is missing'}
                    >
                      <LightbulbIcon className="size-3" />
                      <span>Hint</span>
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
          {understandingCheck.gaps.some((g) => g.hint && revealedHints.has(g.sourceClaimId)) && (
            <div className="space-y-1 rounded border border-amber-200/80 bg-background/80 px-2 py-1.5 text-xs dark:border-amber-800/50">
              {understandingCheck.gaps.map((g, idx) =>
                g.hint && revealedHints.has(g.sourceClaimId) ? (
                  <p key={g.sourceClaimId} className="text-foreground">
                    <span className="font-medium text-muted-foreground">{idx + 1}.</span> {g.hint}
                  </p>
                ) : null,
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5 pt-0.5">
            <Button size="sm" variant="outline" className="h-6 bg-background px-2 text-xs" onClick={onMarkUnderstoodAnyway}>
              Mark understood anyway
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={checking}
              onClick={onRecheck}
            >
              Re-check
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
