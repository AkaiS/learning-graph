import { BookOpenIcon, CheckCircle2Icon, LightbulbIcon, Loader2Icon, XIcon } from 'lucide-react'
import type { GapCheck } from '@/api'
import { VERDICTS } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// Understood + Withdraw once claimed, otherwise I understand this (which runs the gap check).
export function ClaimButton({
  claimedAt,
  hasNotes,
  checking,
  onClaim,
  onWithdraw,
}: {
  claimedAt: string | null
  hasNotes: boolean
  checking: boolean
  onClaim: () => void
  onWithdraw: () => void
}) {
  if (claimedAt) {
    return (
      <span
        className={cn('flex items-center gap-1 rounded-md py-0.5 pr-0.5 pl-1.5 text-xs', VERDICTS.correct.className)}
        title={`Claimed ${new Date(claimedAt).toLocaleDateString()}. Practice tests the claim.`}
      >
        <CheckCircle2Icon className="size-3.5" /> Understood
        <Button
          size="sm"
          variant="ghost"
          className="h-5 px-1 text-xs hover:bg-green-200 dark:hover:bg-green-900"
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
      className="h-6 bg-green-600 px-2 text-xs text-white hover:bg-green-700"
      disabled={!hasNotes || checking}
      onClick={onClaim}
      title={
        !hasNotes
          ? 'Write a note first.'
          : 'Claim it when your notes add up. Challenges start after a claim.'
      }
    >
      {checking ? (
        <Loader2Icon className="size-3.5 animate-spin" />
      ) : (
        <CheckCircle2Icon className="size-3.5" />
      )}
      {checking ? 'Checking…' : 'I understand this'}
    </Button>
  )
}

// The failed gap check's error, or the article parts the notes don't cover yet.
export function GapCheckBanner({
  gapError,
  gapCheck,
  revealedHints,
  checking,
  onToggleHint,
  onOpenPassage,
  onClaimAnyway,
  onRecheck,
  onDismiss,
}: {
  gapError: string | null
  gapCheck: GapCheck | null
  // componentIds whose hint is shown.
  revealedHints: Set<string>
  checking: boolean
  onToggleHint: (componentId: string) => void
  onOpenPassage: (target: PassageTarget) => void
  onClaimAnyway: () => void
  onRecheck: () => void
  onDismiss: () => void
}) {
  if (!gapError && !(gapCheck && gapCheck.gaps.length > 0)) { return null }
  return (
    <div className="mt-1 space-y-1.5 text-xs text-muted-foreground">
      {gapError && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-destructive">
          <span className="flex-1">{gapError}</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs text-foreground" onClick={onClaimAnyway}>
            Claim anyway
          </Button>
        </div>
      )}
      {gapCheck && gapCheck.gaps.length > 0 && (
        <div className="space-y-1.5 rounded-md border bg-amber-50/70 p-2 text-foreground dark:bg-amber-950/30">
          <div className="flex items-start gap-2">
            <p className="flex-1 text-xs">
              <span className="font-medium">
                {gapCheck.gaps.length === 1
                  ? '1 part of the article isn’t covered yet.'
                  : `${gapCheck.gaps.length} parts of the article aren’t covered yet.`}
              </span>{' '}
              <span className="text-muted-foreground">
                Jump to a passage to read it, or claim anyway.
              </span>
            </p>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={onDismiss}
              aria-label="Dismiss gap check"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {gapCheck.gaps.map((g, idx) => {
              const hintOpen = revealedHints.has(g.componentId)
              return (
                <div key={g.componentId} className="inline-flex items-center">
                  <Button
                    size="sm"
                    variant="outline"
                    className={cn(
                      'h-6 gap-1 bg-background px-2 text-xs font-normal',
                      g.status === 'partial' && g.hint && 'rounded-r-none border-r-0',
                    )}
                    onClick={() => onOpenPassage(g.passage)}
                    title={`Highlight this passage in ${g.passage.articleTitle} › ${g.passage.sectionTitle}`}
                  >
                    <BookOpenIcon className="size-3 text-muted-foreground" />
                    <span>
                      {idx + 1}. {g.passage.sectionTitle}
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
                      onClick={() => onToggleHint(g.componentId)}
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
          {gapCheck.gaps.some((g) => g.hint && revealedHints.has(g.componentId)) && (
            <div className="space-y-1 rounded border border-amber-200/80 bg-background/80 px-2 py-1.5 text-xs dark:border-amber-800/50">
              {gapCheck.gaps.map((g, idx) =>
                g.hint && revealedHints.has(g.componentId) ? (
                  <p key={g.componentId} className="text-foreground">
                    <span className="font-medium text-muted-foreground">{idx + 1}.</span> {g.hint}
                  </p>
                ) : null,
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5 pt-0.5">
            <Button size="sm" variant="outline" className="h-6 bg-background px-2 text-xs" onClick={onClaimAnyway}>
              Claim anyway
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
