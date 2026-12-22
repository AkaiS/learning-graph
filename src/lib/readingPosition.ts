import { normalize } from '../../shared/articleText'

/** The block index drops shorter paragraphs and list items. */
const MIN_BLOCK_CHARS = 20

/** KaTeX repeats each formula in hidden MathML, which would make a short block look long enough. */
function textLength(block: Element): number {
  const hidden = [...block.querySelectorAll('.katex-mathml')].reduce((n, el) => n + normalize(el.textContent ?? '').length, 0)
  return normalize(block.textContent ?? '').length - hidden
}

/**
 * The block the learner is reading in the open Web Source: the indexed paragraph or list item
 * nearest the vertical middle of what the reader shows. Null when the reader is hidden or shows
 * another article.
 */
export function readingBlockId(webSourceId: string): string | null {
  const reader = document.querySelector(`[data-reading-web-source="${CSS.escape(webSourceId)}"]`)
  if (!reader?.checkVisibility({ visibilityProperty: true })) { return null }
  const view = reader.getBoundingClientRect()
  const middle = (view.top + view.bottom) / 2
  let nearest: { id: string; distance: number } | null = null
  for (const block of reader.querySelectorAll('p[id], li[id]')) {
    const { top, bottom, height } = block.getBoundingClientRect()
    if (height === 0 || bottom <= view.top || top >= view.bottom) { continue }
    const distance = Math.max(top - middle, middle - bottom, 0)
    if ((!nearest || distance < nearest.distance) && textLength(block) >= MIN_BLOCK_CHARS) { nearest = { id: block.id, distance } }
  }
  return nearest?.id ?? null
}
