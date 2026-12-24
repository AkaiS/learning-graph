import { ChevronDownIcon, GraduationCapIcon, LibraryIcon, MenuIcon, MessageSquareIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { DropdownMenu, Popover } from 'radix-ui'
import { useRef } from 'react'
import type { ComponentProps } from 'react'
import { PracticePanel } from '@/components/Practice'
import { Button } from '@/components/ui/button'

function MenuItem({ icon: Icon, label, count = null, onSelect }: { icon: LucideIcon; label: string; count?: number | null; onSelect: () => void }) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className="flex min-h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-sm outline-none data-[highlighted]:bg-muted"
    >
      <Icon className="size-4 shrink-0" />
      <span className="flex-1">{label}</span>
      {count !== null && <span className="text-xs text-muted-foreground">{count}</span>}
    </DropdownMenu.Item>
  )
}

/** The desktop reader bar's Menu: Sources, Tutor and Practice. Practice opens in a popover on the same button. */
export function ReaderMenu({
  onOpenSources,
  onOpenTutor,
  practice,
}: {
  onOpenSources: () => void
  onOpenTutor: () => void
  practice: {
    count: number | null
    open: boolean
    onOpenChange: (open: boolean) => void
    panel: ComponentProps<typeof PracticePanel>
  }
}) {
  const practiceChosen = useRef(false)
  const practiceRef = useRef<HTMLDivElement>(null)

  return (
    <Popover.Root open={practice.open} onOpenChange={practice.onOpenChange}>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          {/* Anchors the popover and takes focus back from it. Its own click-to-open is off: the button opens the menu. */}
          <Popover.Trigger asChild onClick={(e) => e.preventDefault()}>
            <Button variant="ghost" size="sm" aria-label="Menu">
              <MenuIcon />
              <span className="hidden @[40rem]:inline">Menu</span>
              <ChevronDownIcon />
            </Button>
          </Popover.Trigger>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            // Practice opens only once the menu has closed. Opened earlier, it would close again
            // when the closing menu hands focus back to the button.
            onCloseAutoFocus={(e) => {
              if (!practiceChosen.current) { return }
              practiceChosen.current = false
              e.preventDefault()
              practice.onOpenChange(true)
            }}
            className="z-50 w-52 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
          >
            <MenuItem icon={LibraryIcon} label="Sources" onSelect={onOpenSources} />
            <MenuItem icon={MessageSquareIcon} label="Tutor" onSelect={onOpenTutor} />
            <MenuItem icon={GraduationCapIcon} label="Practice" count={practice.count} onSelect={() => { practiceChosen.current = true }} />
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Popover.Portal>
        <Popover.Content
          ref={practiceRef}
          align="end"
          sideOffset={6}
          aria-label="Practice"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            practiceRef.current?.focus()
          }}
          className="z-50 flex h-[min(560px,80vh)] w-[400px] flex-col overflow-hidden rounded-lg border bg-background shadow-lg outline-none"
        >
          <div className="border-b px-3 py-2 text-sm font-medium">Practice</div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <PracticePanel {...practice.panel} />
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
