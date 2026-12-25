import type { CoursePlace, WebSourceSummary } from '../../shared/types.ts'

type Unit = CoursePlace['chapter']

/** Pages of one lesson, in page order. `unit` is null for pages whose lesson is not known. */
export interface LessonGroup<T> {
  key: string
  unit: Unit
  pages: Array<T>
}

export interface ChapterGroup<T> {
  key: string
  unit: Unit
  lessons: Array<LessonGroup<T>>
}

export interface CourseGroup<T> {
  key: string
  course: string
  pageCount: number
  chapters: Array<ChapterGroup<T>>
}

export interface CourseOutline<T> {
  courses: Array<CourseGroup<T>>
  others: Array<T>
}

interface Placed<T> {
  item: T
  place: CoursePlace
}

/** "4. Evidence of Injury", or the part of it that is known. */
export function unitLabel(unit: Unit): string {
  return [String(unit?.number ?? ''), unit?.title ?? ''].filter(Boolean).join('. ')
}

const keyOf = (text: string) => text.trim().toLowerCase()

/** The courses of the saved pages, A–Z, each once under the name `groupByCourse` heads its group with. */
export function courseNames(sources: Array<Pick<WebSourceSummary, 'coursePlace'>>): Array<string> {
  return groupByCourse(sources, (source) => source.coursePlace ?? null).courses.flatMap(({ course }) => (course ? [course] : []))
}

// The number identifies a chapter or lesson, so pages with a differently written name stay together.
const unitKey = (unit: Unit) => (typeof unit?.number === 'number' ? `#${unit.number}` : keyOf(unit?.title ?? ''))

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

const byNumber = (a: number | null | undefined, b: number | null | undefined) => (a ?? Infinity) === (b ?? Infinity) ? 0 : (a ?? Infinity) - (b ?? Infinity)

function byUnit(a: { unit: Unit }, b: { unit: Unit }): number {
  if (!a.unit || !b.unit) { return Number(!a.unit) - Number(!b.unit) }
  return byNumber(a.unit.number, b.unit.number) || byText(a.unit.title, b.unit.title)
}

function byKey<T>(items: Array<T>, key: (item: T) => string): Map<string, Array<T>> {
  const groups = new Map<string, Array<T>>()
  for (const item of items) {
    const name = key(item)
    const group = groups.get(name)
    if (group) { group.push(item) }
    else { groups.set(name, [item]) }
  }
  return groups
}

function groupsOf<T>(pages: Array<Placed<T>>, part: 'chapter' | 'lesson') {
  return [...byKey(pages, ({ place }) => unitKey(place[part]))]
    .map(([key, members]) => ({ key, members, unit: (members.find(({ place }) => place[part]?.title) ?? members[0]).place[part] }))
    .toSorted(byUnit)
}

/** Splits items into courses, each with its chapters, lessons and pages in order, and the items with no Course Place. */
export function groupByCourse<T>(items: Array<T>, placeOf: (item: T) => CoursePlace | null): CourseOutline<T> {
  const others: Array<T> = []
  const placed: Array<Placed<T>> = []
  for (const item of items) {
    const place = placeOf(item)
    if (place) { placed.push({ item, place }) }
    else { others.push(item) }
  }
  const courses = [...byKey(placed, ({ place }) => keyOf(place.course))]
    .map(([key, pages]) => ({
      key,
      course: pages[0].place.course,
      pageCount: pages.length,
      chapters: groupsOf(pages, 'chapter').map((chapter) => ({
        key: chapter.key,
        unit: chapter.unit,
        lessons: groupsOf(chapter.members, 'lesson').map((lesson) => ({
          key: lesson.key,
          unit: lesson.unit,
          pages: lesson.members
            .toSorted((a, b) => byNumber(a.place.page, b.place.page) || byText(a.place.pageTitle, b.place.pageTitle))
            .map(({ item }) => item),
        })),
      })),
    }))
    .toSorted((a, b) => Number(!a.key) - Number(!b.key) || byText(a.course, b.course))
  return { courses, others }
}
