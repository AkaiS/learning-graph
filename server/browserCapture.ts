import { createHash } from 'node:crypto'
import { DefuddleClass } from 'defuddle/node'
import { JSDOM } from 'jsdom'
import { normalize } from '../shared/articleText.ts'
import { coursePlaceTitle } from '../shared/coursePlace.ts'
import type { CoursePlace } from '../shared/types.ts'
import { readCoursePage } from './courseSites.ts'
import type { KeyTerm } from './keyTerms.ts'
import { NoArticleError, sanitizeAndStructureHtml } from './webCapture.ts'
import type { WebArticle } from './webCapture.ts'

export interface BrowserPage {
  article: WebArticle
  coursePlace: CoursePlace | null
}

const refuseFetch = () => Promise.reject(new Error('A browser capture makes no network request'))

/** Turns the page the learner has open in Chrome into a Web Source body, without any network request. */
export function extractBrowserPage(pageHtml: string, pageUrl: string, tabTitle = ''): BrowserPage {
  const { window } = new JSDOM(pageHtml, { url: pageUrl })
  const doc = window.document
  if (!doc.title) { doc.title = tabTitle }
  const course = readCoursePage(doc, pageUrl)
  // Defuddle's guesses delete short lists and headings such as "Related muscles". A course site's rule has already removed what surrounds the lesson.
  const guesses = course ? { removeLowScoring: false, removeContentPatterns: false } : {}
  // parse() runs no asynchronous extractor. parseAsync() and defuddle/node's Defuddle() do, and those fetch.
  const parsed = new DefuddleClass(doc, { url: pageUrl, useAsync: false, fetch: refuseFetch, ...guesses }).parse()
  const keyTerms = course?.keyTerms.length ? keyTermsHtml(course.keyTerms, doc) : ''
  const pageTitle = normalize(doc.title)
  window.close()

  const html = sanitizeAndStructureHtml(parsed.content + keyTerms, { baseUrl: pageUrl })
  if (!normalize(new JSDOM(html).window.document.body.textContent ?? '')) {
    throw new NoArticleError('No readable article was found on this page')
  }
  const title = normalize(parsed.title) || pageTitle || new URL(pageUrl).hostname
  return {
    article: {
      title: (course && coursePlaceTitle(course.place)) || title,
      siteName: normalize(parsed.site) || null,
      byline: normalize(parsed.author) || null,
      html,
      contentHash: createHash('sha256').update(html).digest('hex'),
    },
    coursePlace: course?.place ?? null,
  }
}

function keyTermsHtml(keyTerms: Array<KeyTerm>, doc: Document): string {
  const section = doc.createElement('section')
  const heading = doc.createElement('h2')
  heading.textContent = 'Key terms'
  section.append(heading)
  for (const { term, definition } of keyTerms) {
    const line = doc.createElement('p')
    const name = doc.createElement('strong')
    name.textContent = term
    line.append(name, `: ${definition}`)
    section.append(line)
  }
  return section.outerHTML
}
