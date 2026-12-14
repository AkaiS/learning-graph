export function graph(page) {
  const pane = () => page.locator('.react-flow')
  const nodeById = (ref) => typeof ref === 'string'
    ? page.locator(`.react-flow__node[data-id="${ref}"]`)
    : page.locator('.react-flow__node').filter({ has: page.getByText(ref.term, { exact: true }) })
  const edgeById = (id) => page.locator(`.react-flow__edge[data-id="${id}"]`)

  async function box(locator) {
    const b = await locator.boundingBox()
    if (!b) { throw new Error('graph: element has no box (not rendered or hidden)') }
    return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }
  }

  async function emptyPoint() {
    const p = await box(pane())
    const taken = await page.locator('.react-flow__node').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
    for (let y = p.y + p.height * 0.25; y < p.y + p.height * 0.9; y += 24) {
      for (let x = p.x + 40; x < p.x + p.width - 220; x += 24) {
        if (!taken.some((r) => x > r.left - 30 && x < r.right + 30 && y > r.top - 30 && y < r.bottom + 30)) { return { x, y } }
      }
    }
    throw new Error('graph: no empty point in the pane')
  }

  return {
    paneBox: () => box(pane()),
    node: nodeById,
    waitNode: (id, state = 'visible') => nodeById(id).waitFor({ state }),
    nodeBox: (id) => box(nodeById(id)),
    edgeCount: () => page.locator('.react-flow__edge').count(),
    edgeIds: () => page.locator('.react-flow__edge').evaluateAll((els) => els.map((e) => e.dataset.id)),
    click: async (id) => { await nodeById(id).click() },
    dblclick: async (id) => { await nodeById(id).dblclick() },
    async drag(id, dx, dy) {
      const b = await box(nodeById(id))
      await page.mouse.move(b.cx, b.cy)
      await page.mouse.down()
      await page.mouse.move(b.cx + dx, b.cy + dy, { steps: 12 })
      await page.mouse.up()
    },
    tap: async (id) => { await nodeById(id).tap() },
    // Pans first: Playwright cannot grab a handle that a toolbar Panel covers.
    async connect(sourceId, targetId) {
      await this.settle()
      const [a, b, p] = [await box(nodeById(sourceId)), await box(nodeById(targetId)), await box(pane())]
      await this.dragPan(p.cx - (a.cx + b.cx) / 2, p.cy - (a.cy + b.cy) / 2)
      await page.waitForTimeout(200)
      await nodeById(sourceId).locator('.react-flow__handle.source').dragTo(nodeById(targetId).locator('.react-flow__handle.target'))
    },
    async edgeLine(id) {
      return edgeById(id).locator('.react-flow__edge-path').evaluate((path) => {
        const m = path.getScreenCTM()
        const at = (l) => { const p = path.getPointAtLength(l); return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f } }
        const len = path.getTotalLength()
        return { start: at(0), end: at(len), mid: at(len / 2) }
      })
    },
    async edgeLook(id) {
      return edgeById(id).evaluate((g) => {
        const path = g.querySelector('.react-flow__edge-path')
        const label = g.querySelector('.react-flow__edge-textwrapper')
        return {
          opacity: Number(getComputedStyle(g).opacity),
          label: label && getComputedStyle(label).display !== 'none' ? label.textContent : null,
          stroke: getComputedStyle(path).stroke,
        }
      })
    },
    async lines() {
      return page.locator('.react-flow__edge').evaluateAll((els) => els.map((g) => {
        const [, source, target] = (g.getAttribute('aria-label') ?? '').match(/^Edge from (\S+) to (\S+)$/) ?? []
        const path = g.querySelector('.react-flow__edge-path')
        const dash = getComputedStyle(path).strokeDasharray
        return { id: g.dataset.id, source, target, dashed: !!dash && dash !== 'none', arrow: path.hasAttribute('marker-end') }
      }))
    },
    async clickEdge(id) {
      const { mid } = await this.edgeLine(id)
      await page.mouse.click(mid.x, mid.y)
    },
    focusedNodeId: () => page.locator('.react-flow__node.node-focus').evaluateAll((els) => els[0]?.dataset.id ?? null),
    partnerNodeId: () => page.locator('.react-flow__node.node-edge-partner').evaluateAll((els) => els[0]?.dataset.id ?? null),
    // Waits until the viewport transform stops changing (Tidy, Fit View and centring animate it).
    async settle(timeout = 3000) {
      const read = () => page.locator('.react-flow__viewport').evaluate((v) => getComputedStyle(v).transform)
      let last = await read()
      for (const end = Date.now() + timeout; Date.now() < end;) {
        await page.waitForTimeout(150)
        const now = await read()
        if (now === last) { return }
        last = now
      }
    },
    // screen = world * zoom + (x, y), with x and y relative to the pane, not the page.
    async viewport() {
      const t = await page.locator('.react-flow__viewport').evaluate((v) => getComputedStyle(v).transform)
      const [a, , , , e, f] = t.match(/matrix\(([^)]+)\)/)[1].split(',').map(Number)
      return { x: e, y: f, zoom: a }
    },
    emptyPoint,
    clickEmpty: async () => { const p = await emptyPoint(); await page.mouse.click(p.x, p.y) },
    // Negative deltaY zooms in.
    async wheel(deltaY) {
      const p = await box(pane())
      await page.mouse.move(p.cx, p.cy)
      await page.mouse.wheel(0, deltaY)
    },
    async dragPan(dx, dy) {
      const p = await emptyPoint()
      await page.mouse.move(p.x, p.y)
      await page.mouse.down()
      await page.mouse.move(p.x + dx, p.y + dy, { steps: 10 })
      await page.mouse.up()
    },
    zoomIn: () => page.getByRole('button', { name: 'Zoom In' }).click(),
    zoomOut: () => page.getByRole('button', { name: 'Zoom Out' }).click(),
    fitView: () => page.getByRole('button', { name: 'Fit View' }).click(),
  }
}

// Needs a page opened with hasTouch. Playwright has no multi-touch API, so these send CDP
// Input.dispatchTouchEvent.
export async function touch(page) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())))
  return {
    async pinch(cx, cy, from, to, steps = 12) {
      const at = (d) => [[cx - d / 2, cy], [cx + d / 2, cy]]
      await send('touchStart', at(from))
      for (let i = 1; i <= steps; i++) { await send('touchMove', at(from + ((to - from) * i) / steps)); await frame() }
      await send('touchEnd', [])
    },
    async pan(x, y, dx, dy, steps = 12) {
      await send('touchStart', [[x, y]])
      for (let i = 1; i <= steps; i++) { await send('touchMove', [[x + (dx * i) / steps, y + (dy * i) / steps]]); await frame() }
      await send('touchEnd', [])
    },
  }
}
