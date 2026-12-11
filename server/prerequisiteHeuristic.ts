export interface HeuristicSignals {
  aId: string
  bId: string
  nameParent: string | null
  refsBToA: number
  refsAToB: number
  introBToA: number
  introAToB: number
  defBToA: string | null
  defAToB: string | null
}

export function candidateDirection(s: HeuristicSignals): string | null {
  if (s.nameParent) { return s.nameParent }
  if (s.defBToA && !s.defAToB && s.refsBToA >= s.refsAToB) { return s.aId }
  if (s.defAToB && !s.defBToA && s.refsAToB >= s.refsBToA) { return s.bId }
  if (s.introBToA > 0 && s.introAToB === 0 && s.refsBToA >= 2 && s.refsBToA >= 3 * s.refsAToB) { return s.aId }
  if (s.introAToB > 0 && s.introBToA === 0 && s.refsAToB >= 2 && s.refsAToB >= 3 * s.refsBToA) { return s.bId }
  return null
}

// True when the one-word name `word` is a word of the longer name `compound`,
// in singular or plural form: "matrix" in "identity matrix", "vertebra" in "thoracic vertebrae".
export function namesPart(word: string, compound: string): boolean {
  const words = compound.split(/\s+/)
  if (word.includes(' ') || words.length < 2) { return false }
  const forms = new Set([word, `${word}s`, `${word}es`, word.replace(/a$/, 'ae'), word.replace(/y$/, 'ies'), word.replace(/[ie]x$/, 'ices')])
  return words.some((w) => forms.has(w))
}
