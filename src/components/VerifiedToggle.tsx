import { ShieldCheckIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface VerifiedState {
  count: number
  on: boolean
  scoped: boolean
  toggle: () => void
}

// "Verified · N": paints the sections that correct Notes cite. Hidden with nothing verified.
export function VerifiedToggle({ verified, phone, className }: { verified: VerifiedState; phone: boolean; className?: string }) {
  if (verified.count === 0) { return null }
  return (
    <button
      type="button"
      aria-pressed={verified.on}
      onClick={verified.toggle}
      title={
        verified.on
          ? 'Hide the sections your correct notes cite'
          : `Show the sections your correct notes cite${verified.scoped ? ' (one concept)' : ''}`
      }
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium',
        phone ? 'min-h-11 px-3' : 'h-8',
        className,
        verified.on
          ? 'border-green-600/40 bg-green-100 text-green-900 dark:border-green-400/40 dark:bg-green-950 dark:text-green-200'
          : 'text-muted-foreground hover:bg-muted',
      )}
    >
      <ShieldCheckIcon className="size-3.5" />
      Verified · {verified.count}
    </button>
  )
}
