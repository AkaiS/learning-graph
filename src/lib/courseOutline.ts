import type { CoursePlace } from '../../shared/types.ts'

/** "4. Evidence of Injury", or the part of it that is known. */
export function unitLabel(unit: CoursePlace['chapter']): string {
  return [unit?.number === undefined || unit.number === null ? '' : String(unit.number), unit?.title ?? ''].filter(Boolean).join('. ')
}
