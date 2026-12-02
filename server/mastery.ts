import { DefaultScheduler, Rating } from 'ts-fsrs'
import type { DefaultSchedulerCard } from 'ts-fsrs'
import type { ChallengeMode, Mastery, MasteryStage, PracticeTargetKind } from '../shared/types.ts'
import type { mastery } from './schema.ts'

export type MasteryRow = typeof mastery.$inferSelect
type CardColumns = Omit<MasteryRow, 'targetKind' | 'targetId' | 'stage' | 'streak' | 'lastPassedAt'>

const STAGES: Array<MasteryStage> = ['untested', 'recalled', 'articulated', 'applied']
const MODES: Array<ChallengeMode> = ['recall', 'articulate', 'apply']
const SAME_DAY_MS = 20 * 60 * 60 * 1000

const scheduler = await DefaultScheduler()

const isHeld = (row: MasteryRow) => row.streak >= 2

export function toMastery(row: MasteryRow): Mastery {
  return { stage: row.stage, held: isHeld(row), dueAt: row.dueAt }
}

function review(row: CardColumns | undefined, kind: PracticeTargetKind, id: string, passed: boolean, now: Date): CardColumns {
  const cardId = `${kind}:${id}`
  const card: DefaultSchedulerCard = row
    ? { ...row, cardId, dueAt: new Date(row.dueAt), lastReviewAt: row.lastReviewAt ? new Date(row.lastReviewAt) : null }
    : scheduler.newCard({ cardId, now })
  const next = scheduler.review({ card, grade: passed ? Rating.Good : Rating.Again, now }).card
  return {
    dueAt: next.dueAt.toISOString(),
    stability: next.stability,
    stabilityFast: next.stabilityFast,
    difficulty: next.difficulty,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state,
    scheduleStatus: next.scheduleStatus,
    learningStep: next.learningStep,
    scheduledDays: next.scheduledDays,
    lastReviewAt: next.lastReviewAt?.toISOString() ?? null,
  }
}

export function replayCard(kind: PracticeTargetKind, id: string, history: Array<{ passed: boolean; at: Date }>): CardColumns | undefined {
  return history
    .toSorted((a, b) => a.at.getTime() - b.at.getTime())
    .reduce<CardColumns | undefined>((row, r) => review(row, kind, id, r.passed, r.at), undefined)
}

export function nextChallenge(row: MasteryRow | undefined, now = new Date()): { mode: ChallengeMode; due: boolean } | null {
  if (!row) { return { mode: 'recall', due: false } }
  const i = STAGES.indexOf(row.stage)
  const due = new Date(row.dueAt) <= now
  if (i === 0) { return { mode: 'recall', due } }
  if (due) { return { mode: MODES[i - 1], due: true } }
  if (isHeld(row) && i < STAGES.length - 1) { return { mode: MODES[i], due: false } }
  return null
}

export function applyResult(
  row: MasteryRow | undefined,
  kind: PracticeTargetKind,
  id: string,
  mode: ChallengeMode,
  passed: boolean,
  now = new Date(),
): MasteryRow {
  const target = MODES.indexOf(mode) + 1
  const current = row ? STAGES.indexOf(row.stage) : 0
  const card = review(row, kind, id, passed, now)
  const base = { targetKind: kind, targetId: id, stage: row?.stage ?? 'untested', streak: row?.streak ?? 0, lastPassedAt: row?.lastPassedAt ?? null }
  if (!passed) {
    return { ...base, ...card, stage: STAGES[Math.min(current, target - 1)], streak: 0 }
  }
  let { stage, streak } = base
  if (target > current) {
    stage = STAGES[target]
    streak = 1
  } else if (target === current) {
    const sameDay = base.lastPassedAt !== null && now.getTime() - new Date(base.lastPassedAt).getTime() < SAME_DAY_MS
    streak = sameDay ? Math.max(streak, 1) : streak + 1
  }
  return { ...base, ...card, stage, streak, lastPassedAt: now.toISOString() }
}
