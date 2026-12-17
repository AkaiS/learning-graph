import type { GraphNode } from '@/api'
import { AppBrand } from '@/components/AppBrand'
import { cn } from '@/lib/utils'
import type { ExperimentSize, LockPolicy } from '@/lib/tutorModel'
import { ExperimentPane } from './tutor-workspace/ExperimentPane'
import { ReferenceSidebar } from './tutor-workspace/ReferenceSidebar'
import { TutorChat } from './tutor-workspace/TutorChat'
import { useTutorWorkspace } from './tutor-workspace/useTutorWorkspace'

const SIZES: Array<{ size: ExperimentSize; label: string }> = [
  { size: 'normal', label: 'Normal' },
  { size: 'larger', label: 'Larger' },
]

const LOCKS: Array<{ lock: LockPolicy; label: string }> = [
  { lock: 'none', label: 'Unlocked' },
  { lock: 'toolkit', label: 'Lock Toolkit' },
  { lock: 'articles', label: 'Lock Articles' },
  { lock: 'both', label: 'Lock Both' },
]

// Branch A progress shown on the header hairline, until progress comes from Practice.
const UNIT_PROGRESS = 67

// Desktop Socratic tutor: the experiment and the chat on the left, the reference
// sidebar (or its rail) on the right.
export function TutorWorkspace({
  nodes,
  onOpenGraph,
  onOpenPractice,
}: {
  nodes: Array<GraphNode>
  onOpenGraph: () => void
  onOpenPractice: () => void
}) {
  const { state, dispatch, chat, side, graphArticle } = useTutorWorkspace()
  const nav = [
    { label: 'Graph', onClick: onOpenGraph },
    { label: 'Tutor', onClick: undefined },
    { label: 'Progress', onClick: onOpenPractice },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-sm [--read-w:46rem]">
      <header className="relative flex h-12 flex-none items-center justify-between gap-4 pr-3 pl-2 @container">
        <div className="flex min-w-0 items-center gap-3.5">
          <AppBrand />
          <nav aria-label="Primary" className="flex gap-0.5">
            {nav.map(({ label, onClick }) => (
              <button
                key={label}
                type="button"
                onClick={onClick}
                aria-current={onClick ? undefined : 'page'}
                className={cn(
                  'rounded-md px-2.5 py-[5px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
                  !onClick && 'bg-muted text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </nav>
          <span className="truncate text-[12.5px] text-muted-foreground">DC circuit fundamentals</span>
        </div>
        <div
          role="group"
          aria-label="Prototype controls"
          className="flex flex-none items-center gap-1.5 rounded-lg border border-dashed py-[3px] pr-1 pl-2"
        >
          <span className="text-[10.5px] tracking-[0.06em] text-muted-foreground uppercase">Prototype</span>
          <div role="group" aria-label="Experiment size" className="inline-flex rounded-md bg-muted p-0.5">
            {SIZES.map(({ size, label }) => (
              <button
                key={size}
                type="button"
                aria-pressed={state.size === size}
                onClick={() => dispatch({ type: 'setSize', size })}
                className={cn(
                  'rounded px-2 py-0.5 text-xs text-muted-foreground',
                  state.size === size && 'bg-background text-foreground shadow-sm',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            aria-label="Tutor lock"
            value={state.lock}
            onChange={(e) => {
              const lock = LOCKS.find((l) => l.lock === e.target.value)?.lock
              if (lock) { dispatch({ type: 'setLock', lock }) }
            }}
            className="h-[26px] rounded-md border bg-background px-[7px] text-xs"
          >
            {LOCKS.map(({ lock, label }) => (
              <option key={lock} value={lock}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div
          role="progressbar"
          aria-label="Branch A progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={UNIT_PROGRESS}
          title={`Branch A · ${UNIT_PROGRESS}%`}
          className="absolute inset-x-0 bottom-0 h-px bg-border"
        >
          <span className="block h-full bg-muted-foreground/55" style={{ width: `${UNIT_PROGRESS}%` }} />
        </div>
      </header>

      <main ref={side.workspaceRef} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <section ref={chat.columnRef} className="flex min-h-0 min-w-[360px] flex-1 flex-col">
          <ExperimentPane size={state.size} wireShorted={state.wireShorted} dispatch={dispatch} />
          <TutorChat
            messages={state.messages}
            draft={state.draft}
            pending={state.pending}
            dispatch={dispatch}
            layout={chat}
          />
        </section>
        <ReferenceSidebar state={state} dispatch={dispatch} side={side} graphArticle={graphArticle} nodes={nodes} />
      </main>
    </div>
  )
}
