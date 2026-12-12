import type { ReactNode } from 'react'
import type { BottomTab } from '@/lib/router'

export type { BottomTab }

export interface LayoutProps {
  reader: ReactNode
  graph: ReactNode
  panel: ReactNode
  challengeOpen: boolean
  // To do and Practice items together.
  practiceCount: number | null
}
