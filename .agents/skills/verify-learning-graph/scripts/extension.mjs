import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { chromium } from './lib.mjs'

const repo = path.resolve(import.meta.dirname, '../../../..')

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

/**
 * Chromium with the built extension in `dist-extension/`. The copy it loads differs from the
 * shipped one in a single value: the manifest's frame-src also allows this run's web port.
 * `clickToolbarButton(page)` clicks the extension's button on that page's tab and returns
 * Chrome's real side panel; Chrome opens it and grants `activeTab` as it does for a user.
 */
export async function extensionBrowser(run, dir) {
  const built = path.join(repo, 'dist-extension')
  if (!fs.existsSync(path.join(built, 'manifest.json'))) { throw new Error('dist-extension/ is missing: run npm run build:extension') }
  const loaded = path.join(dir, 'extension')
  fs.rmSync(loaded, { recursive: true, force: true })
  fs.cpSync(built, loaded, { recursive: true })
  const manifestPath = path.join(loaded, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  manifest.content_security_policy.extension_pages += ` ${run.WEB_URL}`
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

  const port = await freePort()
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${loaded}`,
      `--load-extension=${loaded}`,
      '--enable-unsafe-extension-debugging',
      `--remote-debugging-port=${port}`,
      '--host-resolver-rules=MAP *.nasm.org 127.0.0.1:9',
    ],
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  const cdp = await context.browser().newBrowserCDPSession()
  let viewer = null

  return {
    context,
    id,
    worker,
    async clickToolbarButton(page) {
      const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })
      const tab = targetInfos.find((target) => target.url === page.url())
      if (!tab) { throw new Error(`no tab shows ${page.url()}`) }
      await cdp.send('Extensions.triggerAction', { id, targetId: tab.targetId })
      // Playwright does not list a side panel opened after launch, and a new connection does.
      for (let i = 0; i < 50; i++) {
        const { targetInfos: open } = await cdp.send('Target.getTargets')
        if (open.some((target) => target.url.endsWith('/sidepanel.html'))) { break }
        await new Promise((resolve) => { setTimeout(resolve, 100) })
      }
      viewer ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      const panel = viewer.contexts().flatMap((c) => c.pages()).find((p) => p.url().endsWith('/sidepanel.html'))
      if (!panel) { throw new Error('the side panel did not open') }
      return panel
    },
    async close() {
      await viewer?.close()
      await context.close()
      fs.rmSync(loaded, { recursive: true, force: true })
    },
  }
}
