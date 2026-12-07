import { ArrowLeftIcon, ChevronRightIcon, LoaderIcon, TargetIcon } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '@/api'
import type { Challenge, ChallengeMode, Mastery, MasteryStage, Practice, PracticeItem, PracticeKind, PracticeTargetKind } from '@/api'
import { PassageQuote, VERDICTS } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { clearDraft, loadDraft, saveDraft } from '@/lib/persistence'
import type { ChallengeRef } from '@/lib/router'
import { cn, isSubmitEnter } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

export const STAGE_LABEL: Record<MasteryStage, string> = {
  untested: 'Untested',
  recalled: 'Recalled',
  articulated: 'Articulated',
  applied: 'Applied',
}

const MODE_LABEL: Record<ChallengeMode, string> = {
  recall: 'Recall',
  articulate: 'Explain without key words',
  apply: 'What-if',
}

// Challenges go on the Practice tab; the work left to do goes on the To do tab.
export const PRACTICE_KINDS: Array<PracticeKind> = ['due', 'ready']
export const TODO_KINDS: Array<PracticeKind> = ['define_edge', 'deepen_node', 'revise_edge']

const SECTIONS: Array<{ kind: PracticeKind; title: string }> = [
  { kind: 'due', title: 'Due for review' },
  { kind: 'define_edge', title: 'Define these connections' },
  { kind: 'deepen_node', title: 'Write more about these' },
  { kind: 'revise_edge', title: 'Revise these definitions' },
  { kind: 'ready', title: 'Ready for a challenge' },
]

const SECTION_LIMIT = 5

// The stage a node or edge has reached. Dashed until it is held (passed on two days).
export function StageBadge({ mastery, className }: { mastery?: Mastery; className?: string }) {
  if (!mastery || mastery.stage === 'untested') { return null }
  return (
    <span
      className={cn(
        'rounded px-1 text-[10px] leading-4 font-medium',
        mastery.held ? 'bg-primary text-primary-foreground' : 'border border-dashed border-primary/60',
        className,
      )}
      title={
        mastery.held
          ? `${STAGE_LABEL[mastery.stage]}: passed on two different days`
          : `${STAGE_LABEL[mastery.stage]}: pass it again on a later day to hold it`
      }
    >
      {STAGE_LABEL[mastery.stage]}
    </span>
  )
}

export interface ChallengeTarget {
  targetKind: PracticeTargetKind
  targetId: string
  title: string
}

interface Props {
  practice: Practice | null
  // Which sections to show: PRACTICE_KINDS or TODO_KINDS.
  kinds: Array<PracticeKind>
  activeChallenge: ChallengeTarget | null
  onOpenChallenge: (ref: ChallengeRef) => void
  onCloseChallenge: () => void
  onChallengeGraded: () => void
  onRefresh: () => void
  onSelectNode: (id: string) => void
  onSelectEdge: (id: string) => void
  onOpenPassage: (target: PassageTarget) => void
  // True while a challenge is waiting for an answer, so the app can hide the reader.
  onChallengeOpen: (open: boolean) => void
}

export function PracticePanel({
  practice,
  kinds,
  activeChallenge,
  onOpenChallenge,
  onCloseChallenge,
  onChallengeGraded,
  onRefresh,
  onSelectNode,
  onSelectEdge,
  onOpenPassage,
  onChallengeOpen,
}: Props) {
  const [gradedTarget, setGradedTarget] = useState<ChallengeTarget | null>(null)
  const [expanded, setExpanded] = useState<Set<PracticeKind>>(new Set())

  const handleGraded = useCallback(
    (graded: ChallengeTarget) => {
      setGradedTarget(graded)
      onChallengeGraded()
    },
    [onChallengeGraded],
  )

  const active = activeChallenge ?? gradedTarget

  if (active) {
    return (
      <ChallengeView
        key={`${active.targetKind}:${active.targetId}`}
        target={active}
        onBack={() => {
          setGradedTarget(null)
          onCloseChallenge()
          onChallengeOpen(false)
          onRefresh()
        }}
        onGraded={handleGraded}
        onOpenPassage={onOpenPassage}
        onChallengeOpen={onChallengeOpen}
      />
    )
  }

  if (!practice) { return <p className="p-3 text-sm text-muted-foreground">Loading…</p> }
  if (!practice.items.some((i) => kinds.includes(i.kind))) {
    return (
      <p className="p-3 text-sm text-muted-foreground">
        {kinds.includes('ready')
          ? 'No challenges yet. Mark a node understood, or define an edge, and its challenges show up here.'
          : 'Nothing left to do right now.'}
      </p>
    )
  }

  function open(item: PracticeItem) {
    if (item.kind === 'due' || item.kind === 'ready') {
      setGradedTarget(null)
      onOpenChallenge({ targetKind: item.targetKind, targetId: item.targetId })
    } else if (item.targetKind === 'edge') {
      onSelectEdge(item.targetId)
    } else {
      onSelectNode(item.targetId)
    }
  }

  return (
    <div className="h-full space-y-4 overflow-y-auto p-3 text-sm">
      {SECTIONS.map(({ kind, title }) => {
        const items = kinds.includes(kind) ? practice.items.filter((i) => i.kind === kind) : []
        if (items.length === 0) { return null }
        const shown = expanded.has(kind) ? items : items.slice(0, SECTION_LIMIT)
        const challenge = kind === 'due' || kind === 'ready'
        return (
          <section key={kind}>
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
              {title} <span className="font-normal">({items.length})</span>
            </h3>
            <ul className="divide-y rounded-md border">
              {shown.map((item) => (
                <li key={`${item.targetKind}:${item.targetId}`}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-muted"
                    onClick={() => open(item)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
                    </span>
                    {challenge ? (
                      <TargetIcon className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {items.length > SECTION_LIMIT && (
              <button
                type="button"
                className="mt-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() =>
                  setExpanded((s) => {
                    const next = new Set(s)
                    if (next.has(kind)) { next.delete(kind) }
                    else { next.add(kind) }
                    return next
                  })
                }
              >
                {expanded.has(kind) ? 'Show fewer' : `Show all ${items.length}`}
              </button>
            )}
          </section>
        )
      })}
    </div>
  )
}

function ChallengeView({
  target,
  onBack,
  onGraded,
  onOpenPassage,
  onChallengeOpen,
}: {
  target: ChallengeTarget
  onBack: () => void
  onGraded: (target: ChallengeTarget) => void
  onOpenPassage: (t: PassageTarget) => void
  onChallengeOpen: (open: boolean) => void
}) {
  const draftKey = `challenge:${target.targetKind}:${target.targetId}`
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [answer, setAnswer] = useState(() => loadDraft(draftKey))
  const [grading, setGrading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    saveDraft(draftKey, answer)
  }, [draftKey, answer])

  useEffect(() => {
    const controller = new AbortController()
    onChallengeOpen(true)
    api
      .startChallenge(target.targetKind, target.targetId, controller.signal)
      .then((c) => {
        if (controller.signal.aborted) { return }
        setChallenge(c)
        if (c.result) {
          onChallengeOpen(false)
          onGraded({ targetKind: target.targetKind, targetId: target.targetId, title: target.title })
        }
      })
      .catch((error_: unknown) => {
        if (controller.signal.aborted) { return }
        setError(errorMessage(error_))
      })
    return () => {
      controller.abort()
      onChallengeOpen(false)
    }
  }, [target.targetKind, target.targetId, target.title, onChallengeOpen, onGraded])

  async function submit() {
    if (!challenge || !answer.trim() || grading) { return }
    setGrading(true)
    setError(null)
    try {
      const graded = await api.answerChallenge(challenge.id, answer.trim())
      clearDraft(draftKey)
      setAnswer('')
      setChallenge(graded)
      onChallengeOpen(false)
      onGraded(target)
    } catch (error_) {
      setError(errorMessage(error_))
    } finally {
      setGrading(false)
    }
  }

  const result = challenge?.result ?? null

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b p-2">
        <Button size="icon" variant="ghost" className="size-7" onClick={onBack} title="Back to Practice">
          <ArrowLeftIcon />
        </Button>
        <span className="truncate text-base font-semibold">{target.title}</span>
        {challenge && (
          <span className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs">{MODE_LABEL[challenge.mode]}</span>
        )}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {!challenge && !error && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <LoaderIcon className="size-4 animate-spin" /> Writing a challenge…
          </p>
        )}
        {challenge && (
          <div className="rounded-md border p-3">
            <p>
              <MathText text={challenge.prompt} />
            </p>
            {challenge.bannedWords.length > 0 && (
              <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                Don’t use:
                {challenge.bannedWords.map((w) => (
                  <span
                    key={w}
                    className={cn(
                      'rounded border px-1',
                      result?.usedBannedWords.includes(w) && 'border-destructive text-destructive',
                    )}
                  >
                    {w}
                  </span>
                ))}
              </p>
            )}
          </div>
        )}
        {challenge && !result && (
          <p className="text-xs text-muted-foreground">
            The reader is hidden until you answer. Answer from memory; the check uses the source articles.
          </p>
        )}
        {result && (
          <div className="space-y-2">
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Your answer</p>
              <p className="whitespace-pre-wrap">
                <MathText text={result.answer} />
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 font-medium',
                  result.passed
                    ? 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200'
                    : 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
                )}
              >
                {result.passed ? 'Passed' : 'Not yet'}
              </span>
              <span className={cn('rounded px-1.5 py-0.5', VERDICTS[result.verdict].className)}>
                {VERDICTS[result.verdict].label}
              </span>
              {result.usedBannedWords.length > 0 && (
                <span className="text-destructive">Used: {result.usedBannedWords.join(', ')}</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {stageLine(result.stageBefore, result.stageAfter, result.passed, result.dueAt)}
            </p>
            {result.sourcePassage && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">The scenario was written from:</p>
                <PassageQuote passage={result.sourcePassage} onOpen={onOpenPassage} />
              </div>
            )}
            {result.sourcePassages.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Source Passages behind the judgment:</p>
                {result.sourcePassages.map((p, i) => (
                  <PassageQuote key={i} passage={p} onOpen={onOpenPassage} />
                ))}
              </div>
            )}
          </div>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>

      <div className="space-y-2 border-t p-2">
        {result ? (
          <Button size="sm" onClick={onBack}>
            Back to Practice
          </Button>
        ) : (
          <>
            <Textarea
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              disabled={!challenge || grading}
              onKeyDown={(e) => {
                if (isSubmitEnter(e)) {
                  e.preventDefault()
                  void submit()
                }
              }}
              placeholder="Your answer, from memory"
              className="max-h-60 min-h-20"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground pointer-coarse:invisible">Enter to submit · Shift+Enter for a new line</span>
              <Button size="sm" onClick={() => void submit()} disabled={!challenge || !answer.trim() || grading}>
                {grading && <LoaderIcon className="size-3 animate-spin" />}
                {grading ? 'Checking…' : 'Submit'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function stageLine(before: MasteryStage, after: MasteryStage, passed: boolean, dueAt: string | null): string {
  const change =
    before === after ? `Stage: ${STAGE_LABEL[after]}` : `Stage: ${STAGE_LABEL[before]} → ${STAGE_LABEL[after]}`
  if (!dueAt) { return `${change}.` }
  const wait = untilDue(dueAt)
  if (!passed) { return after === 'untested' || !wait ? `${change}. You can try again now.` : `${change}. You can try again in ${wait}.` }
  return `${change}. Next review in ${wait ?? 'a moment'}.`
}

function untilDue(dueAt: string): string | null {
  const minutes = Math.round((new Date(dueAt).getTime() - Date.now()) / 60_000)
  if (minutes < 1) { return null }
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}
