import type { ReactNode } from 'react'

export type BottomTab = 'selection' | 'todo' | 'practice'

export interface LayoutProps {
  reader: ReactNode
  graph: ReactNode
  panel: ReactNode
  challengeOpen: boolean
  bottomTab: BottomTab
  tabCounts: Record<'todo' | 'practice', number | null>
  onBottomTab: (tab: BottomTab) => void
}

export const BOTTOM_TABS: Array<BottomTab> = ['selection', 'todo', 'practice']

export function tabLabel(tab: BottomTab): string {
  return tab === 'selection' ? 'Selection' : tab === 'todo' ? 'To do' : 'Practice'
}
