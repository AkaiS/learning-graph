import assert from 'node:assert/strict'
import test from 'node:test'
import { coursePlaceTitle, trimmedCoursePlace } from '../shared/coursePlace.ts'
import type { CoursePlace } from '../shared/types.ts'

const empty: CoursePlace = { course: '', chapter: null, lesson: null, page: null, pageTitle: '' }

await test('coursePlaceTitle leaves out the parts that are missing', () => {
  const lesson = { number: 4, title: 'Evidence of Muscular Dysfunction and Increased Injury' }
  assert.equal(coursePlaceTitle({ ...empty, lesson, page: 3, pageTitle: 'Shoulder Dysfunction' }), 'Lesson 4, page 3: Shoulder Dysfunction')
  assert.equal(coursePlaceTitle({ ...empty, page: 3, pageTitle: 'Shoulder Dysfunction' }), 'Page 3: Shoulder Dysfunction')
  assert.equal(coursePlaceTitle({ ...empty, lesson: { number: null, title: 'Evidence' }, pageTitle: 'Shoulder' }), 'Shoulder')
  assert.equal(coursePlaceTitle({ ...empty, lesson, page: 3 }), 'Lesson 4, page 3')
  assert.equal(coursePlaceTitle({ ...empty, lesson: { number: 0, title: '' }, page: 0 }), 'Lesson 0, page 0')
  assert.equal(coursePlaceTitle({ ...empty, course: 'Certified Personal Trainer' }), '')
})

await test('trimmedCoursePlace drops an empty chapter or lesson, and a place with nothing in it', () => {
  assert.equal(trimmedCoursePlace({ ...empty, course: '  ', lesson: { number: null, title: ' ' } }), null)
  assert.deepEqual(trimmedCoursePlace({ ...empty, course: ' CPT ', chapter: { number: 1, title: '' }, lesson: { number: null, title: '' } }), {
    ...empty,
    course: 'CPT',
    chapter: { number: 1, title: '' },
  })
})
