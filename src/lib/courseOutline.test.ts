import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CoursePlace } from '../../shared/types.ts'
import { courseNames, groupByCourse, unitLabel } from './courseOutline.ts'

interface Item {
  id: string
  place: CoursePlace | null
}

function item(id: string, course: string, chapter: CoursePlace['chapter'], lesson: CoursePlace['lesson'], page: number | null): Item {
  return { id, place: { course, chapter, lesson, page, pageTitle: id } }
}

const outline = (items: Array<Item>) => {
  const { courses, others } = groupByCourse(items, ({ place }) => place)
  return {
    others: others.map(({ id }) => id),
    courses: courses.map(({ course, pageCount, chapters }) => ({
      course,
      pageCount,
      lines: chapters.flatMap((chapter) =>
        chapter.lessons.map((lesson) => `${unitLabel(chapter.unit)} / ${unitLabel(lesson.unit)}: ${lesson.pages.map(({ id }) => id).join(' ')}`)),
    })),
  }
}

const one = { number: 1, title: 'Bodies' }
const two = { number: 2, title: 'Training' }
const ten = { number: 10, title: 'Rest' }

await test('courses, chapters, lessons and pages are in number order, and other Sources keep their order', () => {
  const items: Array<Item> = [
    { id: 'wiki', place: null },
    item('t10', 'Trainer', two, ten, 10),
    item('t2', 'Trainer', two, ten, 2),
    item('first', 'Trainer', two, two, 1),
    item('early', 'Trainer', one, ten, 7),
    item('cook', 'Cooking', ten, one, 1),
    { id: 'blog', place: null },
  ]
  assert.deepEqual(outline(items), {
    others: ['wiki', 'blog'],
    courses: [
      { course: 'Cooking', pageCount: 1, lines: ['10. Rest / 1. Bodies: cook'] },
      { course: 'Trainer', pageCount: 4, lines: ['1. Bodies / 10. Rest: early', '2. Training / 2. Training: first', '2. Training / 10. Rest: t2 t10'] },
    ],
  })
})

await test('a chapter is one group by its number, whatever its name, and takes the first name written', () => {
  const items = [
    item('a', 'Trainer', { number: 1, title: '' }, one, 1),
    item('b', ' trainer', { number: 1, title: 'The Modern State' }, one, 2),
    item('c', 'TRAINER', { number: 1, title: 'the modern state' }, one, 3),
  ]
  assert.deepEqual(outline(items).courses, [{ course: 'Trainer', pageCount: 3, lines: ['1. The Modern State / 1. Bodies: a b c'] }])
})

await test('pages with missing parts come last and are not guessed into a lesson', () => {
  const items = [
    item('no course', '', null, null, 1),
    item('no chapter', 'Trainer', null, null, 1),
    item('no page', 'Trainer', one, one, null),
    item('unnumbered', 'Trainer', { number: null, title: 'Appendix' }, null, 1),
    item('page 9', 'Trainer', one, one, 9),
  ]
  assert.deepEqual(outline(items).courses, [
    { course: 'Trainer', pageCount: 4, lines: ['1. Bodies / 1. Bodies: page 9 no page', 'Appendix / : unnumbered', ' / : no chapter'] },
    { course: '', pageCount: 1, lines: [' / : no course'] },
  ])
})

await test('each course is suggested once, whatever its capitals, and unnamed courses and other Sources are not', () => {
  const sources = [item('a', 'Zoology', one, two, 1), item('b', 'Anatomy', one, two, 1), item('c', 'anatomy ', one, two, 2), item('d', '', one, two, 3)]
  assert.deepEqual(courseNames([...sources.map(({ place }) => ({ coursePlace: place })), { coursePlace: null }]), ['Anatomy', 'Zoology'])
})
