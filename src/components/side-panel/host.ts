import { isAllowedParentOrigin, parseExtensionOrigins, parseHostMessage } from '../../../shared/embedBridge'
import type { AppMessage } from '../../../shared/embedBridge'
import type { CapturedPage, PanelTab } from '@/lib/pageSessions'

const CAPTURE_TIMEOUT_MS = 30_000
const HIGHLIGHT_TIMEOUT_MS = 10_000

export interface LiveQuotes {
  found: number
  total: number
}

interface Waiter<T> {
  resolve: (value: T) => void
  reject: (error: Error) => void
}

/** Hands `register` the way to settle the answer, and gives up after `timeoutMs`. */
function answerWithin<T>(timeoutMs: number, register: (waiter: Waiter<T>) => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const answer = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('The page did not answer. Reload it and try again.')), timeoutMs)
    register({ resolve, reject })
  })
  return answer.finally(() => clearTimeout(timer))
}

/**
 * The app side of shared/embedBridge.ts: the browser extension that frames the panel. It trusts
 * only messages from the parent window at an allowed origin.
 */
export function createHost() {
  let parentOrigin: string | null = null
  const captures = new Map<string, Waiter<CapturedPage>>()
  let highlighting: Waiter<LiveQuotes | null> | null = null

  const post = (message: AppMessage) => window.parent.postMessage(message, parentOrigin ?? window.location.origin)

  function listen({ onTab, onError }: { onTab: (tab: PanelTab) => void; onError: (message: string) => void }): () => void {
    if (window.parent === window) { return () => {} }
    const allowed = {
      selfOrigin: window.location.origin,
      extensionOrigins: parseExtensionOrigins(import.meta.env.VITE_LG_EXTENSION_ORIGINS),
    }
    function onMessage(event: MessageEvent) {
      if (event.source !== window.parent || !isAllowedParentOrigin(event.origin, allowed)) { return }
      const message = parseHostMessage(event.data)
      if (!message) { return }
      parentOrigin = event.origin
      switch (message.type) {
        case 'lg:tab':
          onTab({ url: message.url, title: message.title, access: message.access })
          return
        case 'lg:captured':
          captures.get(message.requestId)?.resolve({ url: message.url, title: message.title, html: message.html })
          return
        case 'lg:highlight-result':
          highlighting?.resolve({ found: message.found, total: message.total })
          highlighting = null
          return
        case 'lg:error': {
          const capture = message.requestId === undefined ? undefined : captures.get(message.requestId)
          const waiting = message.requestId === undefined ? highlighting : capture
          if (waiting) { waiting.reject(new Error(message.message)) }
          else { onError(message.message) }
          if (waiting === highlighting) { highlighting = null }
        }
      }
    }
    window.addEventListener('message', onMessage)
    // The parent's origin is not known yet, and lg:ready carries no data.
    window.parent.postMessage({ type: 'lg:ready' } satisfies AppMessage, '*')
    return () => window.removeEventListener('message', onMessage)
  }

  return {
    listen,
    /** Reads the live page at `url`. Never opens a permission prompt. */
    async capture(url: string): Promise<CapturedPage> {
      const requestId = crypto.randomUUID()
      const answer = answerWithin<CapturedPage>(CAPTURE_TIMEOUT_MS, (waiter) => captures.set(requestId, waiter))
      post({ type: 'lg:capture', requestId, url })
      return answer.finally(() => captures.delete(requestId))
    },
    /** Asks Chrome for access to the open tab's site. Call it from a click. */
    allowSite: () => post({ type: 'lg:allow-site' }),
    /** Paints `quotes` on the live page, in place of the last ones. Null when a newer call took over before the page answered. */
    async highlight(quotes: Array<string>): Promise<LiveQuotes | null> {
      highlighting?.resolve(null)
      const answer = answerWithin<LiveQuotes | null>(HIGHLIGHT_TIMEOUT_MS, (waiter) => { highlighting = waiter })
      post({ type: 'lg:highlight', items: quotes.map((quote) => ({ quote })) })
      return answer
    },
    clearHighlight: () => post({ type: 'lg:clear-highlight' }),
    openApp: (path: string) => post({ type: 'lg:open-app', path }),
  }
}

export type Host = ReturnType<typeof createHost>
