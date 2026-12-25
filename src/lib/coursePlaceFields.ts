import type { CoursePlace } from '../../shared/types.ts'

export type PlaceField = 'course' | 'chapterNumber' | 'chapterTitle' | 'lessonNumber' | 'lessonTitle' | 'page' | 'pageTitle'

/** A Course Place as the learner edits it: one text per input, '' for a missing part. */
export type PlaceFields = Record<PlaceField, string>

const PLACE_FIELDS = ['course', 'chapterNumber', 'chapterTitle', 'lessonNumber', 'lessonTitle', 'page', 'pageTitle'] as const satisfies Array<PlaceField>
const NUMBER_FIELDS: ReadonlySet<PlaceField> = new Set(['chapterNumber', 'lessonNumber', 'page'])
const MAX_DIGITS = 6

export function fieldsOf(place: CoursePlace): PlaceFields {
  return {
    course: place.course,
    chapterNumber: String(place.chapter?.number ?? ''),
    chapterTitle: place.chapter?.title ?? '',
    lessonNumber: String(place.lesson?.number ?? ''),
    lessonTitle: place.lesson?.title ?? '',
    page: String(place.page ?? ''),
    pageTitle: place.pageTitle,
  }
}

const numberOf = (text: string) => (text ? Number(text) : null)

export function placeOf(fields: PlaceFields): CoursePlace {
  return {
    course: fields.course,
    chapter: { number: numberOf(fields.chapterNumber), title: fields.chapterTitle },
    lesson: { number: numberOf(fields.lessonNumber), title: fields.lessonTitle },
    page: numberOf(fields.page),
    pageTitle: fields.pageTitle,
  }
}

export function withField(fields: PlaceFields, field: PlaceField, text: string): PlaceFields {
  return { ...fields, [field]: NUMBER_FIELDS.has(field) ? text.replaceAll(/\D/g, '').slice(0, MAX_DIGITS) : text }
}

export function sameFields(a: PlaceFields, b: PlaceFields): boolean {
  return PLACE_FIELDS.every((field) => a[field] === b[field])
}

/** The fields of a new read, keeping each one the learner changed since the read before it. */
export function reread(edited: PlaceFields, before: PlaceFields, found: PlaceFields): PlaceFields {
  const next = { ...found }
  for (const field of PLACE_FIELDS) {
    if (edited[field] !== before[field]) { next[field] = edited[field] }
  }
  return next
}
