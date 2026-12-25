// Settings and message names shared by the extension's pages and its service worker.

// Where Learning Graph runs. The manifest's frame-src allows these local origins and *.ts.net.
export const DEFAULT_ORIGIN = 'http://127.0.0.1:5173'
const ORIGIN_KEY = 'lgOrigin'

// The service worker tells the side panel that the active tab changed.
export const TAB_CHANGED = 'lg-tab-changed'

/** The origin of an http(s) address, or null for anything else. */
export function toOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}

export async function loadOrigin(): Promise<string> {
  const stored: unknown = (await chrome.storage.sync.get(ORIGIN_KEY))[ORIGIN_KEY]
  return (typeof stored === 'string' && toOrigin(stored)) || DEFAULT_ORIGIN
}

export async function saveOrigin(origin: string): Promise<void> {
  await chrome.storage.sync.set({ [ORIGIN_KEY]: origin })
}
