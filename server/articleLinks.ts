// Find the articles a cached Parsoid article links to from its body paragraphs,
// with the sentence that contains each link. Links outside <p> (infoboxes,
// navboxes, "see also" lists) are skipped: they rarely state a relationship.

import { parse } from 'node-html-parser'
import { elementText } from './articleText.ts'

export interface ArticleLink {
  // Target title with spaces, as Wikipedia displays it ("Electric charge").
  target: string
  // The sentence the first link to this target appears in.
  quote: string
  // The link points at a redirect page. Resolve target with resolveRedirects (wikipedia.ts).
  redirect: boolean
}

const PARAGRAPH = /<p\b[^>]*>([\s\S]*?)<\/p>/g
const WIKILINK = /<a\b([^>]*\brel="mw:WikiLink"[^>]*)>([\s\S]*?)<\/a>/g

export function articleLinks(html: string): ArticleLink[] {
  const found = new Map<string, ArticleLink>()
  for (const [, inner] of html.matchAll(PARAGRAPH)) {
    const text = plainText(inner)
    for (const [, attrs, label] of inner.matchAll(WIKILINK)) {
      const href = /\bhref="\.\/([^"#?]+)/.exec(attrs)?.[1]
      if (!href) continue
      const target = displayTitle(decodeEntities(decodeURIComponent(href)))
      if (target.includes(':') || found.has(target)) continue // Help:, File:, Category: ...
      const redirect = /\bmw-redirect\b/.test(attrs)
      found.set(target, { target, quote: sentenceContaining(text, plainText(label)), redirect })
    }
  }
  return [...found.values()]
}

// "electric_charge" -> "Electric charge"
export function displayTitle(raw: string): string {
  const t = raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// Same text the judge reads (articleText.ts): no citation markers, math as LaTeX.
function plainText(html: string): string {
  return elementText(parse(html))
}

function sentenceContaining(text: string, label: string): string {
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z(])/)
  const hit = sentences.find((s) => s.includes(label)) ?? text
  return hit.length > 400 ? `${hit.slice(0, 400)}…` : hit
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}
