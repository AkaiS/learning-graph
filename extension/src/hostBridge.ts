import { parseAppMessage } from '../../shared/embedBridge.ts'
import type { AppMessage, HostMessage, TabAccess } from '../../shared/embedBridge.ts'
import type { HighlightResult } from './pageAgent.ts'
import type { PageSnapshot } from './pageSnapshot.ts'

export interface HostTab {
  /** '' when the extension has no access to the tab. */
  url: string
  title: string
  access: TabAccess
}

/** What the host can do with the tab beside the panel. Only `allowSite` may open a permission prompt. */
export interface HostPage {
  currentTab: () => Promise<HostTab | null>
  /** Reads the page at `url`, and fails when the tab shows another page. */
  snapshot: (url: string) => Promise<PageSnapshot>
  allowSite: () => Promise<void>
  highlight: (quotes: Array<string>) => Promise<HighlightResult>
  clearHighlight: () => Promise<void>
  /** Opens an absolute Learning Graph URL. */
  openApp: (url: string) => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Answers the app framed in `frame` at `appOrigin`. Messages from any other window or origin,
 * and messages that do not parse, are ignored. Call `sendTab` whenever the tab changes.
 */
export function connectHost(frame: HTMLIFrameElement, appOrigin: string, page: HostPage) {
  const post = (message: HostMessage) => frame.contentWindow?.postMessage(message, appOrigin)

  async function sendTab() {
    const tab = await page.currentTab()
    if (tab) { post({ type: 'lg:tab', ...tab }) }
  }

  async function answer(message: AppMessage): Promise<void> {
    switch (message.type) {
      case 'lg:ready':
        return sendTab()
      case 'lg:capture': {
        const { url, title, html } = await page.snapshot(message.url)
        post({ type: 'lg:captured', requestId: message.requestId, url, title, html })
        return
      }
      case 'lg:allow-site':
        await page.allowSite()
        return sendTab()
      case 'lg:highlight':
        post({ type: 'lg:highlight-result', ...(await page.highlight(message.items.map((item) => item.quote))) })
        return
      case 'lg:clear-highlight':
        return page.clearHighlight()
      case 'lg:open-app':
        page.openApp(new URL(message.path, appOrigin).toString())
    }
  }

  const report = (error: unknown, requestId?: string) => post({ type: 'lg:error', requestId, message: messageOf(error) })

  function onMessage(event: MessageEvent) {
    if (event.source !== frame.contentWindow || event.origin !== appOrigin) { return }
    const message = parseAppMessage(event.data)
    if (message) { answer(message).catch((error: unknown) => report(error, message.type === 'lg:capture' ? message.requestId : undefined)) }
  }

  window.addEventListener('message', onMessage)
  return { sendTab: () => void sendTab().catch(report) }
}
