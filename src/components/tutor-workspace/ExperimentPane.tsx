import { useEffect, useRef } from 'react'
import type { Dispatch, ReactNode } from 'react'
import { MathText } from '@/components/MathText'
import { cn } from '@/lib/utils'
import { EXPERIMENT, QUESTIONS_LARGER, QUESTIONS_NORMAL } from '@/lib/tutorModel'
import type { ExperimentQuestion, ExperimentSize, TutorAction } from '@/lib/tutorModel'

// The experiment the learner works through: statement, the real circuit beside its
// Thévenin model, and the numbered questions. It scrolls on its own above the chat.
export function ExperimentPane({
  size,
  wireShorted,
  dispatch,
}: {
  size: ExperimentSize
  wireShorted: boolean
  dispatch: Dispatch<TutorAction>
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0)
  }, [size])

  return (
    <div
      ref={scrollRef}
      tabIndex={-1}
      aria-label="Experiment"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none [scrollbar-gutter:stable]"
    >
      <div className="mx-auto max-w-(--read-w) px-7 pt-[18px] pb-6">
        <p className="mb-1 text-xs text-muted-foreground">{EXPERIMENT.eyebrow}</p>
        <h1 className="mb-2.5 text-[19px] leading-[1.3] font-semibold tracking-tight">{EXPERIMENT.title}</h1>
        <p className="mb-3.5 max-w-[62ch]">
          <MathText text={EXPERIMENT.statement} />
        </p>

        <section
          aria-label="Circuit diagrams"
          className="mb-3.5 rounded-lg border bg-card px-3 py-2"
        >
          <div className="mb-0.5 flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{wireShorted ? 'A–B shorted by a wire' : 'A–B open'}</span>
            <button
              type="button"
              aria-pressed={wireShorted}
              title="Show or remove the A–B wire"
              onClick={() => dispatch({ type: 'toggleWire' })}
              className="inline-flex items-center gap-[7px] rounded-md px-1 py-[3px] text-xs text-muted-foreground hover:text-foreground"
            >
              A–B wire
              <span
                className={cn(
                  'relative h-[15px] w-[26px] rounded-full transition-colors',
                  wireShorted ? 'bg-blue-500 dark:bg-blue-400' : 'bg-neutral-300 dark:bg-neutral-600',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 left-0.5 size-[11px] rounded-full bg-background transition-transform',
                    wireShorted && 'translate-x-[11px]',
                  )}
                />
              </span>
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <figure className="m-0">
              <Circuit
                name="Real circuit"
                label="Real circuit: 12 V source, 4 ohm resistor to node A, 12 ohm from A to B, B at 0 V"
                shorted={wireShorted}
              >
                <Battery x={40} label="12 V" />
                <path className={WIRE} d={`M40,${TOP} H92`} />
                <path className={WIRE} d={zigH(92, 152, TOP)} />
                <text className={LABEL} x="110" y={TOP - 11}>4 Ω</text>
                <path className={WIRE} d={`M152,${TOP} H258.4`} />
                <circle className={DOT} cx="200" cy={TOP} r="2.8" />
                <path className={WIRE} d={`M200,${TOP} V${MID - 30}`} />
                <path className={WIRE} d={zigV(200, MID - 30, MID + 30)} />
                <path className={WIRE} d={`M200,${MID + 30} V${BOT}`} />
                <text className={LABEL} x="213" y={MID + 5}>12 Ω</text>
                <path className={WIRE} d={`M40,${BOT} H258.4`} />
                <circle className={DOT} cx="200" cy={BOT} r="2.8" />
                <text className={DIM} x="112" y={BOT + 16}>0 V reference</text>
              </Circuit>
            </figure>
            <figure className="m-0">
              <Circuit
                name="Thévenin model"
                label="Thévenin model: source V_th = 9 V in series with R_th, terminals A and B"
                shorted={wireShorted}
              >
                <Battery x={40} label={<Subscript base="V" sub="th" rest=" = 9 V" />} />
                <path className={WIRE} d={`M40,${TOP} H132`} />
                <path className={WIRE} d={zigH(132, 192, TOP)} />
                <text className={LABEL} x="140" y={TOP - 11}>
                  <Subscript base="R" sub="th" rest=" = ?" />
                </text>
                <path className={WIRE} d={`M192,${TOP} H258.4`} />
                <path className={WIRE} d={`M40,${BOT} H258.4`} />
              </Circuit>
            </figure>
          </div>
        </section>

        <h2 className="mb-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">Questions</h2>
        <QuestionList questions={QUESTIONS_NORMAL} start={1} />
        {size === 'larger' && (
          <>
            <h3 className="mt-[18px] mb-1.5 text-sm font-semibold">{EXPERIMENT.largerHeading}</h3>
            <p className="mb-3.5 max-w-[62ch]">
              <MathText text={EXPERIMENT.largerStatement} />
            </p>
            <QuestionList questions={QUESTIONS_LARGER} start={QUESTIONS_NORMAL.length + 1} />
          </>
        )}
      </div>
    </div>
  )
}

function QuestionList({ questions, start }: { questions: Array<ExperimentQuestion>; start: number }) {
  return (
    <ol start={start} className="grid list-none gap-0.5">
      {questions.map((q, i) => (
        <li key={q.context} className="grid grid-cols-[26px_1fr] gap-1.5 border-t py-[7px] first:border-t-0">
          <span
            aria-hidden
            className="mt-px grid size-[22px] place-items-center rounded-full bg-muted text-xs font-semibold"
          >
            {start + i}
          </span>
          <div>
            <span className="mb-px block text-xs text-muted-foreground">{q.context}</span>
            <MathText text={q.text} />
          </div>
        </li>
      ))}
    </ol>
  )
}

// ---------- Schematic ----------

const TOP = 24
const BOT = 114
const MID = (TOP + BOT) / 2
const WIRE = 'fill-none stroke-neutral-700 dark:stroke-neutral-300 [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.6]'
const DOT = 'fill-neutral-700 dark:fill-neutral-300'
const TEXT = 'fill-foreground font-serif text-[13.5px]'
const LABEL = 'fill-foreground font-serif text-[12.5px]'
const DIM = 'fill-muted-foreground font-sans text-[11px]'
const SHORT = 'fill-none stroke-blue-500 dark:stroke-blue-400 [stroke-linecap:round] [stroke-width:2.2]'

// A resistor zigzag along a horizontal or vertical run.
function zigH(x1: number, x2: number, y: number): string {
  const lead = 8
  const seg = (x2 - x1 - 2 * lead) / 6
  let d = `M${x1},${y} H${x1 + lead}`
  for (let i = 0; i < 6; i++) { d += ` L${(x1 + lead + seg * (i + 0.5)).toFixed(1)},${y + (i % 2 ? 6 : -6)}` }
  return `${d} L${x2 - lead},${y} H${x2}`
}

function zigV(x: number, y1: number, y2: number): string {
  const lead = 8
  const seg = (y2 - y1 - 2 * lead) / 6
  let d = `M${x},${y1} V${y1 + lead}`
  for (let i = 0; i < 6; i++) { d += ` L${x + (i % 2 ? 6 : -6)},${(y1 + lead + seg * (i + 0.5)).toFixed(1)}` }
  return `${d} L${x},${y2 - lead} V${y2}`
}

function Subscript({ base, sub, rest }: { base: string; sub: string; rest: string }) {
  return (
    <>
      <tspan fontStyle="italic">{base}</tspan>
      <tspan fontSize="9" dy="3">{sub}</tspan>
      <tspan dy="-3">{rest}</tspan>
    </>
  )
}

function Battery({ x, label }: { x: number; label: ReactNode }) {
  const y = MID - 6
  return (
    <>
      <path className={WIRE} d={`M${x},${TOP} V${y}`} />
      <path className={WIRE} style={{ strokeWidth: 2 }} d={`M${x - 13},${y} H${x + 13}`} />
      <path className={WIRE} style={{ strokeWidth: 3.2 }} d={`M${x - 7},${y + 9} H${x + 7}`} />
      <path className={WIRE} d={`M${x},${y + 9} V${BOT}`} />
      <text className={DIM} x={x - 22} y={y + 1}>+</text>
      <text className={LABEL} x={x + 18} y={y + 9}>{label}</text>
    </>
  )
}

// One schematic with terminals A and B: a wire and "I = ?" across them when shorted,
// a 9 V meter reading when open.
function Circuit({
  name,
  label,
  shorted,
  children,
}: {
  name: string
  label: string
  shorted: boolean
  children: ReactNode
}) {
  return (
    <svg viewBox="8 2 324 130" role="img" aria-label={label} className="block h-auto max-h-[136px] w-full">
      {children}
      <text className={DIM} x="10" y="12">{name}</text>
      <circle className={cn(WIRE, 'fill-card')} cx="262" cy={TOP} r="3.6" />
      <circle className={cn(WIRE, 'fill-card')} cx="262" cy={BOT} r="3.6" />
      <text className={TEXT} x="246" y={TOP - 8}>A</text>
      <text className={TEXT} x="246" y={BOT + 17}>B</text>
      <g className={cn('transition-opacity duration-200', !shorted && 'opacity-0')}>
        <path className={SHORT} d={`M265.6,${TOP} H292 V${BOT} H265.6`} />
        <polygon
          className="fill-blue-500 dark:fill-blue-400"
          points={`287.5,${MID - 6} 296.5,${MID - 6} 292,${MID + 3}`}
        />
        <text className={cn(TEXT, 'fill-blue-500 dark:fill-blue-400')} x="300" y={MID + 4}>
          <tspan fontStyle="italic">I</tspan> = ?
        </text>
      </g>
      <g className={cn('transition-opacity duration-200', shorted && 'opacity-0')}>
        <path
          className="fill-none stroke-muted-foreground [stroke-dasharray:3_3] [stroke-width:1.2]"
          d={`M278,${TOP + 10} V${BOT - 10}`}
        />
        <text className={DIM} x="283" y={TOP + 14}>+</text>
        <text className={DIM} x="283" y={BOT - 6}>−</text>
        <text className={LABEL} x="286" y={MID + 4}>9 V</text>
      </g>
    </svg>
  )
}
