import type { ReactNode } from 'react'

export type BottomTab = 'selection' | 'todo' | 'practice'

// What Workspace hands either layout: the three panes, built once, and the bottom tabs.
export interface LayoutProps {
  reader: ReactNode
  graph: ReactNode
  panel: ReactNode
  challengeOpen: boolean
  bottomTab: BottomTab
  // Items in each tab, or null before practice has loaded.
  tabCounts: Record<'todo' | 'practice', number | null>
  onBottomTab: (tab: BottomTab) => void
}

export const BOTTOM_TABS: Array<BottomTab> = ['selection', 'todo', 'practice']

export function tabLabel(tab: BottomTab): string {
  return tab === 'selection' ? 'Selection' : tab === 'todo' ? 'To do' : 'Practice'
}
