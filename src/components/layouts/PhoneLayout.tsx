import { BookOpenIcon, CircleDotIcon, GraduationCapIcon, ListTodoIcon, LockIcon, NetworkIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { tabLabel } from '@/components/layouts/types'
import type { BottomTab, LayoutProps } from '@/components/layouts/types'
import type { PhoneScreen } from '@/lib/router'
import { cn } from '@/lib/utils'

const SCREENS: Array<PhoneScreen> = ['reader', 'graph', 'panel']

type NavKey = 'reader' | 'graph' | BottomTab

// All three panes stay mounted and laid out (hidden with visibility, not display), so
// the reader keeps its scroll position and the graph keeps a real size for React Flow
// and for placing new nodes. The shown pane is opaque and on top because React Flow
// sets visibility: visible on each node, which shows through a hidden parent.
export function PhoneLayout({
  reader,
  graph,
  panel,
  challengeOpen,
  bottomTab,
  tabCounts,
  screen,
  onNavigate,
  hideNav = false,
  aboveNav,
}: LayoutProps & {
  screen: PhoneScreen
  onNavigate: (screen: PhoneScreen, tab?: BottomTab) => void
  hideNav?: boolean
  aboveNav?: ReactNode
}) {
  const slots: Record<PhoneScreen, ReactNode> = { reader, graph, panel }
  const current = screen === 'panel' ? bottomTab : screen
  const items: Array<{ key: NavKey; label: string; icon: LucideIcon; count?: number | null }> = [
    { key: 'reader', label: 'Read', icon: challengeOpen ? LockIcon : BookOpenIcon },
    { key: 'graph', label: 'Graph', icon: NetworkIcon },
    { key: 'selection', label: tabLabel('selection'), icon: CircleDotIcon },
    { key: 'todo', label: tabLabel('todo'), icon: ListTodoIcon, count: tabCounts.todo },
    { key: 'practice', label: tabLabel('practice'), icon: GraduationCapIcon, count: tabCounts.practice },
  ]

  function go(key: NavKey) {
    if (key === 'reader' || key === 'graph') { return onNavigate(key) }
    onNavigate('panel', key)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        {SCREENS.map((s) => (
          <div
            key={s}
            className={cn(
              'absolute inset-0 bg-background',
              s === screen ? 'z-10' : 'invisible pointer-events-none',
            )}
            inert={s !== screen}
            data-phone-screen={s}
          >
            {slots[s]}
          </div>
        ))}
      </div>
      {!hideNav && aboveNav}
      {!hideNav && (
        <nav aria-label="Screens" className="flex border-t bg-background pb-[env(safe-area-inset-bottom)]">
          {items.map(({ key, label, icon: Icon, count }) => (
            <button
              type="button"
              key={key}
              aria-current={current === key ? 'page' : undefined}
              className={cn(
                'flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1 text-[11px] text-muted-foreground',
                current === key && 'font-medium text-foreground',
              )}
              onClick={() => go(key)}
            >
              <Icon className="size-5" />
              <span>
                {label}
                {count !== undefined && count !== null && ` ${count}`}
              </span>
            </button>
          ))}
        </nav>
      )}
    </div>
  )
}
