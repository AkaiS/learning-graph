import { ShieldCheckIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface VerifiedState {
  count: number
  on: boolean
  scoped: boolean
  toggle: () => void
}

/** Shown while the verified sections are painted. Pressing it hides them. */
export function VerifiedToggle({ verified, phone }: { verified: VerifiedState; phone: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={verified.on}
      onClick={verified.toggle}
      title="Hide the sections your correct notes cite"
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border border-green-600/40 bg-green-100 px-2 text-xs font-medium text-green-900 dark:border-green-400/40 dark:bg-green-950 dark:text-green-200',
        phone ? 'min-h-11 px-3' : 'h-6',
      )}
    >
      <ShieldCheckIcon className="size-3.5" />
      Verified · {verified.count}
    </button>
  )
}
