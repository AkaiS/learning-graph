import type { ReactNode } from 'react'

export type BottomTab = 'selection' | 'todo' | 'practice'

export interface LayoutProps {
  reader: ReactNode
  graph: ReactNode
  panel: ReactNode
  challengeOpen: boolean
  // To do and Practice items together.
  practiceCount: number | null
}
