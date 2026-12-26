// A stand-in for the course portal: a single-page app on pages-delivery.nasm.org with INVENTED
// lesson text. Its server refuses any request that does not come from the portal, so only a
// browser that is already on the page can read it. No request reaches the real host.
export const PORTAL_REFERER = 'https://portal.nasm.org/learn'
export const pageUrl = (page) => `https://pages-delivery.nasm.org/s/2/o/2/a/8/p/${page}`

export const COURSE = 'Certified Personal Trainer, 7th Edition'
export const CHAPTER = 'The Modern State of Health and Fitness'
export const LESSON = 'Evidence of Muscular Dysfunction and Increased Injury'

export const QUOTE = 'In this invented survey, two desk workers in five reported a shoulder that tired before the rest of the arm.'
export const TERM = 'Shoulder pinch pattern'
export const DEFINITION = 'An invented label for a shoulder that complains when the arm travels overhead.'

const LESSONS = {
  3: `<h3>SHOULDER DYSFUNCTION</h3>
    <p>The made-up shoulder of this lesson trades steadiness for reach, so small habits show there first. ${QUOTE}</p>
    <p>A <strong>shoulder pinch pattern</strong> often follows, and the learner in our story notices it while painting a ceiling.</p>
    <ul><li>Upper back works late</li><li>Chest works early</li></ul>`,
  4: `<h3>KNEE INJURIES</h3>
    <p>On this invented page the knee takes the blame for choices made at the hip and the ankle. The fictional runners who warmed up with slow squats lost fewer days of training.</p>
    <p>The story ends with a plain rule: look above and below the joint that hurts before you change the joint itself.</p>`,
}

/** The portal's content arrives this long after its address changes, as a single-page app's does. */
const CONTENT_DELAY_MS = 900

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${COURSE}</title>
<style>
  body { margin: 0; font: 16px/1.5 Georgia, serif; }
  .q1 { display: flex; justify-content: space-between; background: #223; color: #fff; padding: 12px 24px; }
  .q2 { display: flex; gap: 32px; padding: 24px; } .q2 > :first-child { flex: 1; } .q3 { width: 240px; border: 1px solid #ccc; padding: 12px; }
  .q4 { display: flex; gap: 12px; justify-content: center; padding: 24px; } [aria-current] { font-weight: bold; }
</style></head>
<body>
<div class="q1"><div><span>CHAPTER 1</span> <span>|</span> <span>${CHAPTER}</span></div><div><span>LESSON 4</span> <span>|</span> <span>${LESSON}</span></div></div>
<div class="q2"><x-lesson></x-lesson><aside class="q3" hidden><div>${TERM}</div><button aria-label="Show definition">+</button><div>${DEFINITION}</div></aside></div>
<div class="q4">${[1, 2, 3, 4].map((n) => `<a href="${n}">${n}</a>`).join('')}</div>
<script>
  const lessons = ${JSON.stringify(LESSONS)}
  const root = document.querySelector('x-lesson').attachShadow({ mode: 'closed' })
  const show = () => {
    const page = location.pathname.split('/').at(-1)
    root.innerHTML = lessons[page] ?? '<p>Not part of this fixture.</p>'
    document.querySelector('aside').hidden = page !== '3'
    for (const link of document.querySelectorAll('.q4 a')) { link.toggleAttribute('aria-current', link.textContent === page); if (link.textContent === page) { link.setAttribute('aria-current', 'page') } }
  }
  document.querySelector('.q4').addEventListener('click', (event) => {
    if (event.target.localName !== 'a') { return }
    event.preventDefault()
    history.pushState(null, '', event.target.getAttribute('href'))
    setTimeout(show, ${CONTENT_DELAY_MS})
  })
  show()
</script>
</body></html>`

/** Answers every nasm.org request of `context`. `refused` and `served` count the answers. */
export async function servePortal(context) {
  const counts = { served: 0, refused: 0 }
  await context.route(/^https?:\/\/([^/]+\.)?nasm\.org\//, async (route) => {
    const referer = await route.request().headerValue('referer')
    if (!referer?.startsWith(new URL(PORTAL_REFERER).origin)) {
      counts.refused++
      return route.fulfill({ status: 403, contentType: 'text/plain', body: 'Open this page from the portal.' })
    }
    counts.served++
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
  })
  return counts
}
