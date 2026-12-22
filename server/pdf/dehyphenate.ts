import { normalize } from '../../shared/articleText.ts'
import type { PdfBBox, PdfBlockFlag, PdfInline, PdfLine, PdfLineJoin } from '../../shared/pdfTypes.ts'

/** One printed line (pdfjs) or one region of a block (MinerU), before it is joined into a block. */
export interface TextPiece {
  page: number
  bbox: PdfBBox
  /** Cleaned by cleanPdfText or built from cleaned runs. Ends in U+00AD only when the word continues on the next piece. */
  text: string
  /** Offsets into `text`. */
  inline: Array<PdfInline>
}

export const SOFT_HYPHEN = '\u00AD'
const LIGATURES = /[\uFB00-\uFB06]/g
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g
const CONTROL = /\p{Cc}/gu

/**
 * N1 and N2 for one run of text: NFC, Latin ligatures expanded, zero-width characters dropped,
 * control characters and Unicode spaces as U+0020. Soft hyphens stay; joinPieces reads a final one.
 */
export function cleanRun(raw: string): string {
  return raw.normalize('NFC').replaceAll(LIGATURES, (c) => c.normalize('NFKC')).replaceAll(INVISIBLE, '').replaceAll(CONTROL, ' ')
}

/**
 * cleanRun, every soft hyphen dropped, then whitespace collapsed and trimmed (I1). A final soft
 * hyphen right after a word stays, to say the word continues on the next piece.
 */
export function cleanPdfText(raw: string): string {
  const text = normalize(cleanRun(raw))
  const unhyphenated = text.replaceAll(SOFT_HYPHEN, '')
  const body = normalize(unhyphenated)
  const continues = text.endsWith(SOFT_HYPHEN) && /\S$/u.test(unhyphenated)
  return continues && body ? body + SOFT_HYPHEN : body
}

const TOKEN = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu
const HYPHENATED_END = /[\p{L}\p{N}]-$/u

function endsMidWord(text: string): boolean {
  return text.endsWith(SOFT_HYPHEN) || HYPHENATED_END.test(text)
}

/** How often each lowercased word or hyphenated compound appears whole in the document (N4's `V`). */
export type Vocabulary = ReadonlyMap<string, number>

/**
 * Counts every word that is not split across two pieces. `blocks` is each block's piece texts
 * in order; a word broken at a piece end and the rest of it on the next piece are left out.
 */
export function buildVocabulary(blocks: Iterable<ReadonlyArray<string>>): Vocabulary {
  const counts = new Map<string, number>()
  for (const texts of blocks) {
    texts.forEach((text, i) => {
      const tokens = Array.from(text.matchAll(TOKEN), (m) => m[0].toLowerCase())
      if (i > 0 && endsMidWord(texts[i - 1])) { tokens.shift() }
      if (i < texts.length - 1 && endsMidWord(text)) { tokens.pop() }
      for (const token of tokens) { counts.set(token, (counts.get(token) ?? 0) + 1) }
    })
  }
  return counts
}

interface Join {
  /** `before` as it appears in the block text: without a removed hyphen. */
  kept: string
  join: Exclude<PdfLineJoin, 'end'>
  guessed: boolean
}

/** N3 and N4: how `before` connects to the piece `after` it. */
function joinRule(before: string, after: string, vocabulary: Vocabulary): Join {
  if (before.endsWith(String.raw`\]`) || after.startsWith(String.raw`\[`)) { return { kept: before, join: 'space', guessed: false } }
  if (before.endsWith(SOFT_HYPHEN)) { return { kept: before.slice(0, -1), join: 'dehyphenated', guessed: false } }
  if (HYPHENATED_END.test(before)) {
    const left = /([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)-$/u.exec(before)?.[1] ?? ''
    const right = /^[\p{L}\p{N}]+/u.exec(after)?.[0]
    if (!right || /^[\p{Lu}\p{N}]/u.test(right)) { return { kept: before, join: 'hyphen_kept', guessed: false } }
    const joined = vocabulary.get(`${left}${right}`.toLowerCase()) ?? 0
    const compound = vocabulary.get(`${left}-${right}`.toLowerCase()) ?? 0
    if (compound > joined) { return { kept: before, join: 'hyphen_kept', guessed: false } }
    return { kept: before.slice(0, -1), join: 'dehyphenated', guessed: joined === 0 }
  }
  if (/[\u2013\u2014/]$/u.test(before)) { return { kept: before, join: 'none', guessed: false } }
  return { kept: before, join: 'space', guessed: false }
}

export interface JoinedText {
  text: string
  lines: Array<PdfLine>
  inline: Array<PdfInline>
  flags: Array<PdfBlockFlag>
}

/**
 * Joins a block's pieces into its text, with one PdfLine per piece (I4) and each piece's inline
 * spans moved to block offsets. Display math (`\[...\]`) always sits between spaces, as the
 * reader prints it. A hyphen dropped without the vocabulary's support flags `hyphenation_guess`.
 */
export function joinPieces(pieces: ReadonlyArray<TextPiece>, vocabulary: Vocabulary): JoinedText {
  let text = ''
  let guessed = false
  const lines: Array<PdfLine> = []
  const inline: Array<PdfInline> = []
  pieces.forEach((piece, i) => {
    const next = pieces[i + 1]
    const rule: Join = next ? joinRule(piece.text, next.text, vocabulary) : { kept: piece.text.replace(/\u00AD$/u, ''), join: 'space', guessed: false }
    guessed ||= rule.guessed
    const start = text.length
    text += rule.kept
    lines.push({ page: piece.page, bbox: piece.bbox, start, end: text.length, join: next ? rule.join : 'end' })
    for (const span of piece.inline) {
      inline.push({ ...span, start: start + Math.min(span.start, rule.kept.length), end: start + Math.min(span.end, rule.kept.length) })
    }
    if (next && rule.join === 'space') { text += ' ' }
  })
  return {
    text,
    lines,
    inline: inline.filter((s) => s.end > s.start || s.kind === 'footnote_ref').toSorted((a, b) => a.start - b.start),
    flags: guessed ? ['hyphenation_guess'] : [],
  }
}
