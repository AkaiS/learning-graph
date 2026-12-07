import { parse } from 'node-html-parser'
import { elementText, SKIPPED_CONTAINERS, SKIPPED_SECTIONS, sectionTitle } from './articleText.ts'

export interface ArticleLink {
  target: string
  quote: string
  redirect: boolean
}

const PARAGRAPH = /<p\b[^>]*>([\s\S]*?)<\/p>/g
const WIKILINK = /<a\b([^>]*\brel="mw:WikiLink"[^>]*)>([\s\S]*?)<\/a>/g

export function articleLinks(html: string): Array<ArticleLink> {
  const found = new Map<string, ArticleLink>()
  for (const [, inner] of html.matchAll(PARAGRAPH)) {
    const text = plainText(inner)
    for (const [, attrs, label] of inner.matchAll(WIKILINK)) {
      const href = /\bhref="\.\/([^"#?]+)/.exec(attrs)?.[1]
      if (!href) { continue }
      const target = displayTitle(decodeEntities(decodeURIComponent(href)))
      if (target.includes(':') || found.has(target)) { continue } // Help:, File:, Category: ...
      const redirect = /\bmw-redirect\b/.test(attrs)
      found.set(target, { target, quote: sentenceContaining(text, plainText(label)), redirect })
    }
  }
  return [...found.values()]
}

export interface IntroTarget {
  paragraphId: string | null
  sentence: string
}

export interface IntroParagraph {
  id: string | null
  sentences: Array<string>
}

export interface LinkStats {
  counts: Map<string, { count: number; redirect: boolean }>
  introCounts: Map<string, { count: number; redirect: boolean }>
  introTargets: Map<string, IntroTarget>
  introParagraphs: Array<IntroParagraph>
  leadTargets: Map<string, string>
  leadSentences: Array<string>
}

export function linkStats(html: string): LinkStats {
  const counts: LinkStats['counts'] = new Map()
  const introCounts: LinkStats['introCounts'] = new Map()
  const introTargets = new Map<string, IntroTarget>()
  const introParagraphs: Array<IntroParagraph> = []
  const leadTargets = new Map<string, string>()
  let leadSentences: Array<string> | null = null
  for (const p of parse(html).querySelectorAll('p')) {
    if (p.closest(SKIPPED_CONTAINERS)) { continue }
    const section = sectionTitle(p)
    if (SKIPPED_SECTIONS.has(section.toLowerCase())) { continue }
    const text = elementText(p)
    const isIntro = section === 'Introduction' && text.length >= 20
    const paragraphId = p.getAttribute('id') ?? null
    const introSents = isIntro ? splitSentences(text) : null
    if (introSents) { introParagraphs.push({ id: paragraphId, sentences: introSents }) }
    const lead: Array<string> | null = !leadSentences && introSents ? introSents.slice(0, 2) : null
    if (lead) { leadSentences = lead }
    for (const a of p.querySelectorAll('a[rel="mw:WikiLink"]')) {
      const href = /^\.\/([^#?]+)/.exec(a.getAttribute('href') ?? '')?.[1]
      if (!href) { continue }
      const target = displayTitle(decodeEntities(decodeURIComponent(href)))
      if (target.includes(':')) { continue }
      const redirect = a.classList.contains('mw-redirect')
      const prev = counts.get(target)
      counts.set(target, { count: (prev?.count ?? 0) + 1, redirect: prev?.redirect || redirect })
      if (introSents) {
        const prevIntro = introCounts.get(target)
        introCounts.set(target, { count: (prevIntro?.count ?? 0) + 1, redirect: prevIntro?.redirect || redirect })
        if (!introTargets.has(target)) {
          const label = elementText(a)
          const sentence = introSents.find((s) => s.includes(label)) ?? text
          introTargets.set(target, { paragraphId, sentence })
        }
      }
      if (lead && !leadTargets.has(target)) {
        const label = elementText(a)
        const sentence = lead.find((s) => s.includes(label))
        if (sentence) { leadTargets.set(target, sentence) }
      }
    }
  }
  return { counts, introCounts, introTargets, introParagraphs, leadTargets, leadSentences: leadSentences ?? [] }
}

export function splitSentences(text: string): Array<string> {
  return text.split(/(?<=[.!?])\s+(?=[A-Z(])/)
}

export function displayTitle(raw: string): string {
  const t = raw.replaceAll('_', ' ').replaceAll(/\s+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function plainText(html: string): string {
  return elementText(parse(html))
}

function sentenceContaining(text: string, label: string): string {
  const sentences = splitSentences(text)
  const hit = sentences.find((s) => s.includes(label)) ?? text
  return hit.length > 400 ? `${hit.slice(0, 400)}…` : hit
}

function decodeEntities(s: string): string {
  return s
    .replaceAll(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replaceAll(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
}
