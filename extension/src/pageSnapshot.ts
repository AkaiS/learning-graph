export interface PageSnapshot {
  url: string
  title: string
  html: string
}

const QUIET_MS = 500
const MAX_WAIT_MS = 5000
const POLL_MS = 100

const SKIPPED = 'script:not([type="application/ld+json"]), style, link, template, iframe, frame, object, embed, input, textarea'

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE

const isHtml = (el: Element): el is HTMLElement => el.namespaceURI === 'http://www.w3.org/1999/xhtml'
const isSlot = (el: Element): el is HTMLSlotElement => isHtml(el) && el.localName === 'slot'

export function shadowRootOf(el: Element): ShadowRoot | null {
  // Only a content script has chrome.dom, which also opens closed roots.
  return isHtml(el) && typeof chrome !== 'undefined' && chrome.dom ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot
}

function composedChildren(el: Element): Array<Node> {
  if (isSlot(el)) {
    const assigned = el.assignedNodes()
    if (assigned.length > 0) { return assigned }
  }
  return [...(shadowRootOf(el) ?? el).childNodes]
}

/**
 * The page as the learner sees it: shadow roots in place and slots filled, as an inert copy.
 * An element that is not rendered is marked `hidden`, because the copy has no stylesheets.
 */
export function composedHtml(doc: Document): string {
  const inert = doc.implementation.createHTMLDocument('')
  const copyInto = (parent: Element, node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(inert.importNode(node))
      return
    }
    if (!isElement(node) || node.matches(SKIPPED)) { return }
    let into = parent
    if (!isSlot(node)) {
      into = inert.importNode(node, false)
      parent.append(into)
      if (!node.closest('head')) { into.toggleAttribute('hidden', getComputedStyle(node).display === 'none') }
    }
    for (const child of composedChildren(node)) { copyInto(into, child) }
  }
  const holder = inert.createElement('div')
  copyInto(holder, doc.documentElement)
  return holder.innerHTML
}

let lastRead: { url: string; body: string } | null = null
const bodyOf = (html: string) => html.slice(html.indexOf('<body'))

/**
 * Reads the page once it has stopped changing. A single-page portal changes the address before
 * the content, so content equal to the last page's is not taken for the new address until the
 * time runs out. Null when the address changed during the read.
 */
export async function snapshotPage(doc: Document = document): Promise<PageSnapshot | null> {
  const url = doc.location.href
  const started = performance.now()
  let html = composedHtml(doc)
  let quietSince = started
  for (;;) {
    const now = performance.now()
    const stale = lastRead !== null && lastRead.url !== url && lastRead.body === bodyOf(html)
    if (now - started >= MAX_WAIT_MS || (now - quietSince >= QUIET_MS && !stale)) { break }
    await new Promise((resolve) => { setTimeout(resolve, POLL_MS) })
    if (doc.location.href !== url) { return null }
    const next = composedHtml(doc)
    if (next !== html) {
      html = next
      quietSince = performance.now()
    }
  }
  lastRead = { url, body: bodyOf(html) }
  return { url, title: doc.title, html }
}
