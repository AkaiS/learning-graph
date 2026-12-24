import type { CoursePlace } from './types.ts'

/** The Web Source title of a course page, such as "Lesson 4, page 3: Shoulder Dysfunction". Empty when the place names none of its parts. */
export function coursePlaceTitle({ lesson, page, pageTitle }: CoursePlace): string {
  const lessonNumber = lesson?.number ?? null
  const position = [lessonNumber === null ? '' : `lesson ${lessonNumber}`, page === null ? '' : `page ${page}`].filter(Boolean).join(', ')
  const name = pageTitle.trim()
  const label = position && `${position[0].toUpperCase()}${position.slice(1)}`
  return [label, name].filter(Boolean).join(': ')
}

/** The title of a Web Source: its Course Place when that names a part, else the page's own title. */
export function webSourceTitle(place: CoursePlace | null, pageTitle: string): string {
  return (place && coursePlaceTitle(place)) || pageTitle
}

function trimmedUnit(unit: CoursePlace['chapter']): CoursePlace['chapter'] {
  const title = unit?.title.trim() ?? ''
  const number = unit?.number ?? null
  return number === null && !title ? null : { number, title }
}

/** The place with its text trimmed and an empty chapter or lesson as null, or null when every part is empty. */
export function trimmedCoursePlace(place: CoursePlace): CoursePlace | null {
  const trimmed = {
    course: place.course.trim(),
    chapter: trimmedUnit(place.chapter),
    lesson: trimmedUnit(place.lesson),
    page: place.page,
    pageTitle: place.pageTitle.trim(),
  }
  return trimmed.course || trimmed.chapter || trimmed.lesson || trimmed.page !== null || trimmed.pageTitle ? trimmed : null
}
