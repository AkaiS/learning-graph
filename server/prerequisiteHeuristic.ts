export interface HeuristicSignals {
  aId: string
  bId: string
  refsBToA: number
  refsAToB: number
  introBToA: number
  introAToB: number
  defBToA: string | null
  defAToB: string | null
}

export function candidateDirection(s: HeuristicSignals): string | null {
  if (s.defBToA && !s.defAToB && s.refsBToA >= s.refsAToB) { return s.aId }
  if (s.defAToB && !s.defBToA && s.refsAToB >= s.refsBToA) { return s.bId }
  if (s.introBToA > 0 && s.introAToB === 0 && s.refsBToA >= 2 && s.refsBToA >= 3 * s.refsAToB) { return s.aId }
  if (s.introAToB > 0 && s.introBToA === 0 && s.refsAToB >= 2 && s.refsAToB >= 3 * s.refsBToA) { return s.bId }
  return null
}
