import type { TabAccess } from '../../shared/embedBridge.ts'
import { loadOrigin, TAB_CHANGED } from './config.ts'
import { connectHost } from './hostBridge.ts'
import type { HostPage } from './hostBridge.ts'
import type {} from './pageAgent.ts'

const PAGE_AGENT = 'page-agent.js'

type OpenTab = chrome.tabs.Tab & { id: number }

async function activeTab(): Promise<OpenTab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined) { throw new Error('No tab is open beside the panel.') }
  return { ...tab, id: tab.id }
}

const siteOf = (url: string) => `${new URL(url).origin}/*`
const withoutHash = (url: string) => url.split('#')[0]

async function accessTo(tab: OpenTab): Promise<TabAccess> {
  if (!tab.url || !/^https?:/.test(tab.url)) { return 'none' }
  if (await chrome.permissions.contains({ origins: [siteOf(tab.url)] })) { return 'site' }
  const probe = chrome.scripting.executeScript({ target: { tabId: tab.id }, injectImmediately: true, func: () => true })
  return probe.then(() => 'tab' as const, () => 'none' as const)
}

/** Runs `func` in the tab. chrome.scripting serializes it, so it stands alone. */
async function inPage<Args extends Array<unknown>, Result>(tab: OpenTab, func: (...args: Args) => Result, args: Args) {
  const target = { tabId: tab.id }
  try {
    await chrome.scripting.executeScript({ target, files: [PAGE_AGENT] })
  } catch {
    throw new Error('Learning Graph has no access to this page. Click its button in Chrome’s toolbar.')
  }
  const [injection] = await chrome.scripting.executeScript({ target, func, args })
  return injection?.result
}

const page: HostPage = {
  currentTab: async () => {
    const tab = await activeTab()
    return { url: tab.url ?? '', title: tab.title ?? '', access: await accessTo(tab) }
  },
  snapshot: async (url) => {
    const tab = await activeTab()
    const snapshot = tab.url && withoutHash(tab.url) === withoutHash(url) ? await inPage(tab, () => globalThis.__lgPageAgent?.snapshot(), []) : null
    if (!snapshot || withoutHash(snapshot.url) !== withoutHash(url)) { throw new Error('The page changed while it was being read. Read it again.') }
    return snapshot
  },
  allowSite: async () => {
    const { url } = await activeTab()
    if (!url) { throw new Error('Click the Learning Graph button in Chrome’s toolbar first.') }
    await chrome.permissions.request({ origins: [siteOf(url)] })
  },
  highlight: async (quotes) => {
    const result = await inPage(await activeTab(), (wanted: Array<string>) => globalThis.__lgPageAgent?.highlight(wanted), [quotes])
    if (!result) { throw new Error('The page did not answer. Reload it and try again.') }
    return result
  },
  clearHighlight: async () => {
    await inPage(await activeTab(), () => globalThis.__lgPageAgent?.clear(), [])
  },
  openApp: (url) => void chrome.tabs.create({ url }),
}

const origin = await loadOrigin()
const frame = document.querySelector('iframe')
if (!frame) { throw new Error('sidepanel.html has no iframe') }
const bridge = connectHost(frame, origin, page)
frame.src = `${origin}/?embed=sidepanel`

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (typeof message === 'object' && message !== null && 'type' in message && message.type === TAB_CHANGED) { bridge.sendTab() }
})
