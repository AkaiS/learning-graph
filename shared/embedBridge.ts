// The postMessage protocol between the side-panel extension page (the host) and Learning
// Graph running in its iframe at `/?embed=sidepanel` (the app). Both sides parse every
// message with these schemas and drop anything else.
import { z } from 'zod/mini'

const MAX_HIGHLIGHT_ITEMS = 500

/** 'tab' lasts while the tab stays on its site, after a click on the toolbar button. 'site' lasts until the learner removes it. */
export const TabAccess = z.enum(['none', 'tab', 'site'])
export type TabAccess = z.infer<typeof TabAccess>

export const HostMessage = z.discriminatedUnion('type', [
  // The tab beside the panel. Chrome hides the address ('') of a tab the extension has no access to.
  z.object({ type: z.literal('lg:tab'), url: z.string(), title: z.string(), access: TabAccess }),
  // The live page's DOM, answering one lg:capture.
  z.object({ type: z.literal('lg:captured'), requestId: z.string(), url: z.string(), title: z.string(), html: z.string() }),
  // How many lg:highlight quotes were found on the live page.
  z.object({ type: z.literal('lg:highlight-result'), found: z.number(), total: z.number() }),
  // A failed lg:capture (with its requestId) or any other host failure.
  z.object({ type: z.literal('lg:error'), requestId: z.optional(z.string()), message: z.string() }),
])
export type HostMessage = z.infer<typeof HostMessage>

export const AppMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('lg:ready') }),
  // Reads the page at `url`. The host refuses when the tab is on another page by then, and never opens a permission prompt.
  z.object({ type: z.literal('lg:capture'), requestId: z.string(), url: z.string() }),
  // Sent only from a click: Chrome asks the learner for access to this tab's site and no other.
  z.object({ type: z.literal('lg:allow-site') }),
  z.object({
    type: z.literal('lg:highlight'),
    items: z.array(z.object({ quote: z.string() })).check(z.maxLength(MAX_HIGHLIGHT_ITEMS)),
  }),
  z.object({ type: z.literal('lg:clear-highlight') }),
  // An app path such as `/?src=<id>#read`. Never a protocol-relative `//host` URL.
  z.object({ type: z.literal('lg:open-app'), path: z.string().check(z.regex(/^\/(?!\/)/)) }),
])
export type AppMessage = z.infer<typeof AppMessage>

export function parseHostMessage(data: unknown): HostMessage | null {
  const parsed = HostMessage.safeParse(data)
  return parsed.success ? parsed.data : null
}

export function parseAppMessage(data: unknown): AppMessage | null {
  const parsed = AppMessage.safeParse(data)
  return parsed.success ? parsed.data : null
}

const EXTENSION_ID = /^[a-p]{32}$/
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/

/**
 * The extension origins named in a comma-separated list of extension ids or
 * `chrome-extension://<id>` origins (LG_EXTENSION_IDS). Anything else is dropped.
 */
export function parseExtensionOrigins(raw: string | undefined): Array<string> {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/\/+$/, ''))
    .map((entry) => (EXTENSION_ID.test(entry) ? `chrome-extension://${entry}` : entry))
    .filter((entry) => EXTENSION_ORIGIN.test(entry))
}

/**
 * Whether the app accepts messages from a parent window at `origin`: Learning Graph's own
 * origin (a same-origin test host), or a Chromium extension. With extension origins
 * configured, only those extensions.
 */
export function isAllowedParentOrigin(
  origin: string,
  allowed: { selfOrigin: string; extensionOrigins: ReadonlyArray<string> },
): boolean {
  if (origin === allowed.selfOrigin) { return true }
  if (!EXTENSION_ORIGIN.test(origin)) { return false }
  return allowed.extensionOrigins.length === 0 || allowed.extensionOrigins.includes(origin)
}

/** The `Content-Security-Policy` value that lets only Learning Graph and the given extensions frame the app. */
export function frameAncestorsPolicy(extensionOrigins: ReadonlyArray<string>): string {
  return ["frame-ancestors 'self'", ...extensionOrigins].join(' ')
}
