/**
 * Mounts the real App against the real server and decides the order in which the replies arrive.
 * Every scenario ends with one check: once all replies are in, the screen equals a fresh load.
 *
 * `npm run test:sync` adds random runs. A failure names its seed: SYNC_SEED=<seed> SYNC_RUNS=1 npm run test:sync
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'

const RUNS = Number(process.env.SYNC_RUNS ?? 0)
const FIRST_SEED = Number(process.env.SYNC_SEED ?? 1001)

// --- Server: its own process, port and database, and no Claude login ---

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const address = probe.address()
    assert.ok(address && typeof address === 'object')
    probe.close(() => resolve(address.port))
  })
})

let port = 0
const realFetch = globalThis.fetch
const send = (method: string, route: string, body?: RequestInit['body']) =>
  realFetch(`http://127.0.0.1:${port}/api${route}`, {
    method,
    body,
    headers: { authorization: 'Bearer sync-test', 'content-type': 'application/json' },
  })

async function arrange(method: string, route: string, body?: unknown): Promise<string> {
  const res = await send(method, route, body === undefined ? undefined : JSON.stringify(body))
  const text = await res.text()
  assert.ok(res.ok, `${method} ${route}: ${res.status} ${text}`)
  return text
}

let stopServer = async () => {}
after(() => stopServer())

// Started here and not while this file loads. A server started before a failed import outlives the test.
before(async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-sync-'))
  port = await freePort()
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      API_PORT: String(port),
      API_HOST: '127.0.0.1',
      LG_DB_PATH: path.join(stateDir, 'learning-graph.db'),
      LG_CAPTURE_TOKEN: 'sync-test',
      CLAUDE_CONFIG_DIR: stateDir,
      ANTHROPIC_API_KEY: '',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const exited = new Promise((done) => { server.once('exit', done) })
  stopServer = async () => {
    server.kill('SIGKILL')
    await exited
    fs.rmSync(stateDir, { recursive: true, force: true })
  }

  const deadline = Date.now() + 30_000
  let last = 'no answer'
  while (Date.now() < deadline) {
    assert.equal(server.exitCode, null, 'the server exited before it answered')
    try {
      const res = await send('GET', '/graph')
      if (res.ok) { return }
      last = `HTTP ${res.status}`
    } catch (error) {
      last = String(error)
    }
    await new Promise((done) => { setTimeout(done, 50) })
  }
  assert.fail(`the server was not ready after 30 s: ${last}`)
})

// --- Browser: jsdom, plus the layout APIs React Flow needs before it draws a node ---

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })

class FixedSizeObserver {
  callback: ResizeObserverCallback
  constructor(callback: ResizeObserverCallback) { this.callback = callback }
  observe(target: Element) {
    const size = [{ inlineSize: 800, blockSize: 600 }]
    const entry = {
      target,
      contentRect: { x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => null },
      borderBoxSize: size,
      contentBoxSize: size,
      devicePixelContentBoxSize: size,
    }
    setTimeout(() => this.callback([entry], this), 0)
  }
  unobserve() {}
  disconnect() {}
}
class IdentityMatrix { m22 = 1 }

Object.defineProperties(dom.HTMLElement.prototype, {
  offsetWidth: { get: () => 150 },
  offsetHeight: { get: () => 40 },
})
dom.Element.prototype.scrollIntoView = () => {}
dom.Element.prototype.scrollTo = () => {}
const layout = { ResizeObserver: FixedSizeObserver, DOMMatrixReadOnly: IdentityMatrix, CSS: { escape: (s: string) => s } }
Object.assign(dom, layout, {
  confirm: () => true,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
})
const { localStorage, Event, ...domGlobals } = Object.getOwnPropertyDescriptors(dom)
Object.defineProperties(globalThis, Object.fromEntries(
  Object.entries(domGlobals).filter(([key]) => !(key in globalThis)),
))
// Node has its own version of these two.
Object.defineProperties(globalThis, { localStorage, Event })
Object.assign(globalThis, layout, { IS_REACT_ACT_ENVIRONMENT: true })

// --- Network: requests reach the server in the order the app sent them. Only the replies are held. ---

interface HeldReply {
  name: string
  response: Promise<Response>
  release: (response: Response) => void
}
let held: Array<HeldReply> = []
let trace: Array<string> = []
let lastSent: Promise<unknown> = Promise.resolve()

const MODEL_ROUTE = /\/(judge|answer|check-understanding)$|^\/prerequisites\/suggest$|^\/challenges/
const WIKIPEDIA_ROUTE = /^\/(search|articles)\b/

async function respond(method: string, route: string, body: RequestInit['body']): Promise<Response> {
  if (MODEL_ROUTE.test(route)) { return Response.json({ error: 'no source article' }, { status: 502 }) }
  if (WIKIPEDIA_ROUTE.test(route)) { return Response.json([]) }
  const res = await send(method, route, body)
  // Read here, so that releasing the reply does not wait for the network again.
  const text = await res.text()
  return new Response(res.status === 204 ? null : text, { status: res.status })
}

globalThis.fetch = (input, init) => new Promise((resolve, reject) => {
  const route = String(input).replace(/^.*\/api/, '')
  const method = init?.method ?? 'GET'
  init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  const response = lastSent.then(() => respond(method, route, init?.body))
  lastSent = response.catch(() => {})
  held.push({ name: `${method} ${route}`, response, release: resolve })
})

// React checks for a DOM when it loads, so it loads after the globals above. Node cannot import CSS.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier.endsWith('.css') ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context),
})
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: App } = await import('@/App')

const tick = () => act(async () => { await new Promise((done) => { setTimeout(done, 3) }) })

async function deliver(reply: HeldReply) {
  held = held.filter((r) => r !== reply)
  trace.push(`  reply ${reply.name}`)
  const response = await reply.response
  await act(async () => reply.release(response))
  await tick()
}

/** Delivers replies until the app stops asking. `keep` holds back the replies whose name it matches. */
async function settle({ keep, random = () => 0 }: { keep?: RegExp; random?: () => number } = {}) {
  for (let quiet = 0; quiet < 3;) {
    const ready = held.filter((r) => !keep?.test(r.name))
    if (ready.length > 0) {
      quiet = 0
      await deliver(ready[Math.floor(random() * ready.length)])
    } else {
      quiet++
      await tick()
    }
  }
}

/** Delivers every other reply first, then the one `late` matches. */
async function settleWithLate(late: RegExp) {
  await settle({ keep: late })
  const reply = held.find((r) => late.test(r.name))
  assert.ok(reply, `no held reply matches ${late}`)
  await deliver(reply)
  await settle()
}

// --- User actions and what the user sees ---

const all = (selector: string) => [...dom.document.querySelectorAll<HTMLElement>(selector)]
const entryTabs = () => all('[role=tablist][aria-label="Entry kind"] button')

async function click(element: HTMLElement | undefined, what: string) {
  assert.ok(element, `${what} is not on screen`)
  await act(async () => element.click())
  await tick()
}

async function open(nodeId: string) {
  trace.push(`open ${nodeId}`)
  await click(all(`.react-flow__node[data-id="${nodeId}"]`)[0], `node ${nodeId}`)
}

async function write(kind: 'Notes' | 'Questions', text: string) {
  trace.push(`save "${text}" in ${kind}`)
  await click(entryTabs().find((b) => b.textContent?.startsWith(kind)), `${kind} tab`)
  const box = all('textarea').at(-1)
  assert.ok(box, 'the entry text box is not on screen')
  await act(async () => {
    // React tracks `value` on the element, so the prototype's setter is what makes this look typed.
    Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set?.call(box, text)
    box.dispatchEvent(new dom.Event('input', { bubbles: true }))
  })
  await click(all('button').findLast((b) => b.textContent === 'Save'), 'Save')
}

async function tidy() {
  trace.push('tidy')
  await click(all('button').find((b) => b.textContent?.trim().startsWith('Tidy')), 'Tidy')
}

async function deleteFirstEntry() {
  trace.push('delete the first entry')
  await click(all('[data-entry-id] [aria-label=Delete]')[0], 'Delete')
}

function screen() {
  return {
    nodes: all('.react-flow__node').map((e) => `${e.textContent} ${e.style.transform}`).toSorted(),
    headings: all('h2').map((e) => e.textContent),
    tabs: entryTabs().map((e) => e.textContent),
    entries: all('[data-entry-id]').map((e) => e.querySelector('p')?.textContent ?? '').toSorted(),
  }
}

let root: Root | null = null
async function mount() {
  const container = dom.document.querySelector('#root')
  assert.ok(container)
  const mounted = createRoot(container)
  root = mounted
  await act(async () => mounted.render(<App />))
  await tick()
}
async function unmount() {
  await act(async () => root?.unmount())
  root = null
}
afterEach(unmount)

/** Opens the app on two new Concept Nodes, before any reply has arrived. */
async function start() {
  await unmount()
  held = []
  trace = []
  const { nodes }: { nodes: Array<{ id: string }> } = JSON.parse(await arrange('GET', '/graph'))
  for (const { id } of nodes) { await arrange('DELETE', `/nodes/${id}`) }
  // A term Wikipedia does not have, and no automatic lookup, so no request leaves this machine.
  const add = async (term: string, x: number) => {
    const node: { id: string } = JSON.parse(await arrange('POST', '/nodes', { term, x, y: 0, autoResolveWikipedia: false }))
    return node.id
  }
  const ids = [await add('Qzxv A', 0), await add('Qzxv B', 5)]
  dom.localStorage.clear()
  dom.history.replaceState(null, '', '/')
  await mount()
  return ids
}

async function assertEqualsFreshLoad() {
  const live = screen()
  trace.push('load the same URL again')
  await unmount()
  await mount()
  await settle()
  assert.deepEqual(live, screen())
}

/** Adds the clicks and replies so far to any failure, so that it can be replayed. */
async function traced(label: string, run: () => Promise<void>) {
  try {
    await run()
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}\n${trace.join('\n')}`, { cause: error })
  }
}

const scenario = (name: string, run: () => Promise<void>) => void test(name, () => traced(name, run))

// --- Scenarios ---

for (const [kind, reply] of [['Questions', /^POST .*\/questions$/], ['Notes', /^POST .*\/notes$/]] as const) {
  scenario(`${kind}: save on A, open B, return to A, then the save reply arrives`, async () => {
    const [a, b] = await start()
    await settle()
    await open(a)
    await settle()
    await write(kind, 'About A')
    await open(b)
    await open(a)
    await settleWithLate(reply)
    assert.deepEqual(screen().entries, ['About A'])
    await assertEqualsFreshLoad()
  })

  scenario(`${kind}: save on A, open B, then the save reply arrives`, async () => {
    const [a, b] = await start()
    await settle()
    await open(a)
    await settle()
    await write(kind, 'About A')
    await open(b)
    await settleWithLate(reply)
    assert.deepEqual(screen().entries, [])
    await assertEqualsFreshLoad()
  })
}

scenario('Tidy keeps the new positions when the first edges/suggest reply arrives after it', async () => {
  await start()
  await settle({ keep: /edges\/suggest/ })
  const before = screen().nodes
  await tidy()
  await settleWithLate(/edges\/suggest/)
  assert.notDeepEqual(screen().nodes, before)
  await assertEqualsFreshLoad()
})

/** xorshift32: the same seed gives the same clicks and the same reply order. */
function seededRandom(seed: number) {
  let x = (seed * 2_654_435_761) >>> 0
  const next = () => {
    x ^= x << 13; x >>>= 0
    x ^= x >>> 17
    x ^= x << 5; x >>>= 0
    return x / 2 ** 32
  }
  // Neighbouring seeds start out alike.
  for (let i = 0; i < 5; i++) { next() }
  return next
}

let saved = 0
async function randomRun(random: () => number) {
  const ids = await start()
  if (random() < 0.7) { await settle({ random }) }
  for (let i = 0; i < 14; i++) {
    if (held.length > 0 && random() < 0.5) {
      await deliver(held[Math.floor(random() * held.length)])
      continue
    }
    const action = random()
    if (action < 0.45) {
      const id = ids[Math.floor(random() * ids.length)]
      if (all(`.react-flow__node[data-id="${id}"]`).length > 0) { await open(id) }
    } else if (action < 0.79) {
      if (entryTabs().length > 0) { await write(action < 0.62 ? 'Questions' : 'Notes', `Text ${++saved}`) }
    } else if (action < 0.9) {
      if (all('.react-flow__node').length > 0) { await tidy() }
    } else if (all('[data-entry-id] [aria-label=Delete]').length > 0) { await deleteFirstEntry() }
  }
  await settle({ random })
  await assertEqualsFreshLoad()
}

void test(`${RUNS} random runs from seed ${FIRST_SEED}`, { skip: RUNS === 0 }, async () => {
  const failures: Array<string> = []
  for (let seed = FIRST_SEED; seed < FIRST_SEED + RUNS; seed++) {
    try {
      await traced(`seed ${seed}`, () => randomRun(seededRandom(seed)))
    } catch (error) {
      failures.push(String(error))
    }
  }
  assert.equal(failures.length, 0, `${failures.length} of ${RUNS} runs failed\n\n${failures.slice(0, 2).join('\n\n')}`)
  assert.ok(saved > RUNS, `only ${saved} entries were saved, so these runs prove little`)
})
