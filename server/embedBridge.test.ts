import assert from 'node:assert/strict'
import test from 'node:test'
import {
  frameAncestorsPolicy,
  isAllowedParentOrigin,
  parseAppMessage,
  parseExtensionOrigins,
  parseHostMessage,
} from '../shared/embedBridge.ts'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const EXT = `chrome-extension://${ID}`
const SELF = 'http://127.0.0.1:5173'

await test('host messages parse only in their declared shapes', () => {
  const tab = { type: 'lg:tab', url: 'https://a.example/p', title: 'P', access: 'site' }
  assert.deepEqual(parseHostMessage(tab), tab)
  assert.ok(parseHostMessage({ type: 'lg:captured', requestId: 'r1', url: 'https://a.example/p', title: 'P', html: '<p>x</p>' }))
  assert.ok(parseHostMessage({ type: 'lg:highlight-result', found: 1, total: 2 }))
  assert.ok(parseHostMessage({ type: 'lg:error', message: 'no access' }))
  assert.ok(parseHostMessage({ type: 'lg:error', requestId: 'r1', message: 'no access' }))

  const rejected: Array<unknown> = [
    null,
    'lg:tab',
    { type: 'lg:tab', url: 'https://a.example/p', title: 'P' },
    { type: 'lg:tab', url: 'https://a.example/p', title: 'P', access: 'all' },
    { type: 'lg:tab', url: 42, title: 'P', access: 'site' },
    { type: 'lg:captured', url: 'https://a.example/p', title: 'P', html: '<p>x</p>' },
    { type: 'lg:highlight-result', found: '1', total: 2 },
    { type: 'lg:error' },
    { type: 'lg:capture', requestId: 'r1' },
    { type: 'lg:unknown' },
  ]
  for (const data of rejected) { assert.equal(parseHostMessage(data), null, JSON.stringify(data)) }
})

await test('app messages parse only in their declared shapes', () => {
  assert.deepEqual(parseAppMessage({ type: 'lg:ready' }), { type: 'lg:ready' })
  assert.ok(parseAppMessage({ type: 'lg:capture', requestId: 'r1', url: 'https://a.example/p' }))
  assert.ok(parseAppMessage({ type: 'lg:highlight', items: [{ quote: 'a' }, { quote: 'b' }] }))
  assert.ok(parseAppMessage({ type: 'lg:clear-highlight' }))
  assert.ok(parseAppMessage({ type: 'lg:allow-site' }))
  assert.ok(parseAppMessage({ type: 'lg:open-app', path: '/?src=abc#read' }))

  const rejected: Array<unknown> = [
    { type: 'lg:capture' },
    { type: 'lg:capture', requestId: 'r1' },
    { type: 'lg:highlight', items: [{ text: 'a' }] },
    { type: 'lg:highlight', items: Array.from({ length: 501 }, () => ({ quote: 'a' })) },
    { type: 'lg:open-app', path: 'https://evil.example/' },
    { type: 'lg:open-app', path: '//evil.example/' },
    { type: 'lg:open-app', path: 'javascript:alert(1)' },
    { type: 'lg:tab', url: 'https://a.example', title: 'A', access: 'site' },
  ]
  for (const data of rejected) { assert.equal(parseAppMessage(data), null, JSON.stringify(data)) }
})

await test('the app accepts its own origin and Chromium extensions, and only the listed ones when configured', () => {
  const open = { selfOrigin: SELF, extensionOrigins: [] }
  assert.equal(isAllowedParentOrigin(SELF, open), true)
  assert.equal(isAllowedParentOrigin(EXT, open), true)
  for (const origin of ['https://evil.example', 'http://localhost:5173', 'chrome-extension://short', 'null', '']) {
    assert.equal(isAllowedParentOrigin(origin, open), false, origin)
  }

  const pinned = { selfOrigin: SELF, extensionOrigins: [EXT] }
  assert.equal(isAllowedParentOrigin(EXT, pinned), true)
  assert.equal(isAllowedParentOrigin(SELF, pinned), true)
  assert.equal(isAllowedParentOrigin(`chrome-extension://${'p'.repeat(32)}`, pinned), false)
})

await test('extension origins accept bare ids and origins, and drop anything else', () => {
  assert.deepEqual(parseExtensionOrigins(undefined), [])
  assert.deepEqual(parseExtensionOrigins(` ${ID} , ${EXT.toUpperCase()}/ , https://evil.example, zzz `), [EXT, EXT])
  assert.equal(frameAncestorsPolicy([]), "frame-ancestors 'self'")
  assert.equal(frameAncestorsPolicy([EXT]), `frame-ancestors 'self' ${EXT}`)
})
