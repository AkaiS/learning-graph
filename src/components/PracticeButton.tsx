import { GraduationCapIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import type { ComponentProps } from 'react'
import { PracticePanel } from '@/components/Practice'
import { Button } from '@/components/ui/button'

// Desktop Practice (To do + Practice merged) behind one button with a count.
export function PracticeButton({
  count,
  open,
  onOpenChange,
  panel,
}: {
  count: number | null
  open: boolean
  onOpenChange: (open: boolean) => void
  panel: ComponentProps<typeof PracticePanel>
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <Button variant={open ? 'secondary' : 'outline'} size="sm">
          <GraduationCapIcon /> Practice
          {count !== null && <span className="text-xs text-muted-foreground">{count}</span>}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 flex h-[min(560px,80vh)] w-[400px] flex-col overflow-hidden rounded-lg border bg-background shadow-lg"
        >
          <div className="border-b px-3 py-2 text-sm font-medium">Practice</div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <PracticePanel {...panel} />
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
