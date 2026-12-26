// Writes the Golden Set as local web pages for a person to read: runs/review/index.html, one page for each full
// Source, and label.html, where a person judges a small set without seeing the expected or the judge's verdicts.
// Usage: npm run eval:synthesis:review -- [--runs <runs file>]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { Dataset, documentsOf } from './dataset.ts'
import type { Case, Mark } from './dataset.ts'
import { Outcome, placeCase } from './score.ts'

const { values: args } = parseArgs({ options: { runs: { type: 'string' } } })

/** Chosen where people can differ: sound reasoned links, subtle wrong causes, an overstatement, and a missing passage. */
const LABEL_SET = [
  'electromagnet-always', 'ground-charge-wikipedia', 'light-electrons', 'bolt-charge', 'power-line-removed',
  'meissner-zero-resistance', 'thin-wire', 'free-electron-per-atom', 'battery-chemicals', 'slow-electrons',
]

const dir = mkdtempSync(join(tmpdir(), 'lg-synthesis-review-'))
process.env.LG_DB_PATH = join(dir, 'app.db')
const { db } = await import('../../server/db.ts')
const { saveDocuments } = await import('./sources.ts')
const { VARIANTS } = await import('./variants.ts')

const dataset = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'dataset.json'), 'utf8')))
const documents = await saveDocuments(dataset.documents)
const placed = dataset.cases.map((c) => placeCase(c, new Map([...documents].map(([id, d]) => [id, d.paragraphs]))))

const Saved = z.object({ id: z.string(), variant: z.enum(VARIANTS), repeat: z.number(), outcome: Outcome })
const saved = args.runs ? readFileSync(args.runs, 'utf8').split('\n').filter(Boolean).map((line) => Saved.parse(JSON.parse(line))) : []

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const words = (value: string) => value.replaceAll('_', ' ').replaceAll('-', ' ')

function titleOf(id: string): string {
  const meta = dataset.documents.find((d) => d.id === id)
  const doc = documents.get(id)
  if (!meta || !doc) { throw new Error(`No document ${id}`) }
  return `${doc.title} (${{ wikipedia: 'Wikipedia', web: 'Web Source', pdf: 'PDF Source' }[meta.kind]})`
}

type Placed = Mark & { at: string }

function paragraphOf({ at, document }: Placed) {
  const id = at.slice(document.length + 1)
  const paragraph = documents.get(document)?.paragraphs.find((p) => p.id === id)
  if (!paragraph) { throw new Error(`No paragraph ${at}`) }
  return paragraph
}

/** The whole sentences of `text` that `quote` touches. */
function sentencesAround(text: string, quote: string): string {
  const start = text.indexOf(quote)
  const end = start + quote.length
  const breaks = [...text.matchAll(/[.!?]["”)]?\s+(?=["“(]?[A-Z0-9])/gu)].map((m) => m.index + m[0].length)
  const from = breaks.findLast((b) => b <= start) ?? 0
  const to = breaks.find((b) => b >= end) ?? text.length
  return `${escape(text.slice(from, start))}<mark>${escape(quote)}</mark>${escape(text.slice(end, to))}`
}

const sourceLink = (m: Placed) => `<a href="source-${m.document}.html#${m.at.slice(m.document.length + 1)}">${escape(titleOf(m.document))}</a>`

const passage = (m: Placed) =>
  `<li class="${m.stance}"><b>${m.stance === 'supports' ? 'Supports' : 'Contradicts'}</b> ${sentencesAround(paragraphOf(m).text, m.quote)} <small>${sourceLink(m)}</small></li>`

const STYLE = `<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:52rem;margin:2rem auto;padding:0 1rem}
article{border-top:1px solid #8886;padding:1rem 0}h2{font-size:1.15rem;margin:.2rem 0 .6rem}ul{padding-left:1.1rem}li{margin:.4rem 0}
mark{background:#ffd54a66;color:inherit}.supports b{color:#1a7f37}.contradicts b{color:#c62828}small,.meta{opacity:.75;font-size:.85rem}
:target{outline:3px solid #ffb300}button{font:inherit;padding:.4rem .8rem;margin:.2rem}button[aria-pressed=true]{background:#1f6feb;color:#fff}
textarea{width:100%;min-height:3rem;font:inherit}</style>`

const LINK_WORDS = { follows: 'The link follows from the facts.', needs_step: 'The link needs a step that the Sources do not give.', overstated: 'The link is overstated.', contradicted: 'The Sources contradict the link.' }

function judged(c: Case): string {
  const runs = saved.filter((r) => r.id === c.id)
  if (runs.length === 0) { return '' }
  const lines = runs.map(({ variant, repeat, outcome: { verdict, error, parts } }) => {
    const detail = parts ? ` ${LINK_WORDS[parts.link.status]} ${escape(parts.link.step ?? '')}<ul>${parts.facts.map((f) => `<li>${f.status}: ${escape(f.claim)}</li>`).join('')}</ul>` : ''
    return `<li><b>${words(variant)}</b>, run ${repeat}: ${error ? `error: ${escape(error)}` : words(verdict ?? '')}.${detail}</li>`
  })
  return `<details><summary>What the judge answered (${runs.length} runs)</summary><ul>${lines.join('')}</ul></details>`
}

const cases = placed.map(({ case: c, facts, linkMarks }) => `<article id="${c.id}">
<div class="meta">${c.id} · ${words(c.kind)} · ${escape(c.a.term)} → ${escape(c.b.term)}</div>
<h2>${escape(c.statement)}</h2>
<p>Expected: <b>${words(c.expected)}</b>. ${LINK_WORDS[c.link]} ${escape(c.step ?? '')}</p>
${c.pair ? `<p class="meta">Made from <a href="#${c.pair.of}">${c.pair.of}</a>. Changed: ${escape(c.pair.change)}.</p>` : ''}
${facts.map((f, i) => `<p><b>Fact, ${f.status}:</b> ${escape(c.facts[i].claim)}</p><ul>${f.marks.map(passage).join('')}</ul>`).join('\n')}
${linkMarks.length > 0 ? `<p><b>About the link:</b></p><ul>${linkMarks.map(passage).join('')}</ul>` : ''}
${c.absence ? `<p><b>How the missing facts were checked:</b> ${escape(c.absence)}</p>` : ''}
${c.doubt ? `<p><b>Doubt:</b> ${escape(c.doubt)}</p>` : ''}
<p class="meta">Checked against: ${documentsOf(c).map((d) => `<a href="source-${d}.html">${escape(titleOf(d))}</a>`).join(', ')}</p>
${judged(c)}
</article>`)

const labels = LABEL_SET.map((id) => {
  const p = placed.find((q) => q.case.id === id)
  if (!p) { throw new Error(`No case ${id} to label`) }
  const { case: c, facts, linkMarks } = p
  const shown = new Map([...facts.flatMap((f) => f.marks), ...linkMarks].map((m): [string, Placed] => [m.at, m]))
  return `<article data-id="${c.id}"><div class="meta">${escape(c.a.term)} → ${escape(c.b.term)}</div><h2>${escape(c.statement)}</h2>
<details><summary>What the Sources say (${shown.size} paragraphs)</summary><ul>${[...shown.values()].map((m) => `<li>${escape(paragraphOf(m).text)} <small>${sourceLink(m)}</small></li>`).join('')}</ul></details>
<p class="meta">All of its Sources: ${documentsOf(c).map((d) => `<a href="source-${d}.html">${escape(titleOf(d))}</a>`).join(', ')}</p>
<div>${['correct', 'partially_correct', 'incorrect', 'not_addressed'].map((v) => `<button type="button" aria-pressed="false" data-verdict="${v}">${words(v)}</button>`).join('')}</div>
<textarea aria-label="What step is missing or wrong" placeholder="What step is missing or wrong? (optional)"></textarea></article>`
})

const LABEL_SCRIPT = `<script>
const key='synthesis-labels-${dataset.version}',labels=JSON.parse(localStorage.getItem(key)||'{}')
for(const a of document.querySelectorAll('article')){const id=a.dataset.id,buttons=[...a.querySelectorAll('button')],note=a.querySelector('textarea')
const draw=()=>{for(const b of buttons)b.setAttribute('aria-pressed',String(labels[id]?.verdict===b.dataset.verdict))}
const save=(change)=>{labels[id]={...labels[id],...change};localStorage.setItem(key,JSON.stringify(labels));draw()}
for(const b of buttons)b.onclick=()=>save({verdict:b.dataset.verdict});note.value=labels[id]?.step||'';note.oninput=()=>save({step:note.value});draw()}
document.querySelector('#save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({dataset:'${dataset.version}',labels},null,2)]));a.download='synthesis-labels.json';a.click()}
</script>`

const out = join(import.meta.dirname, 'runs/review')
mkdirSync(out, { recursive: true })
const page = (name: string, title: string, body: string) => writeFileSync(join(out, name), `<!doctype html><html lang="en"><title>${escape(title)}</title>${STYLE}<h1>${escape(title)}</h1>${body}</html>`)

page('index.html', `Synthesis Golden Set ${dataset.version}`, `<p>${placed.length} statements. Each one shows the facts it rests on and the full sentences that settle them. Open a Source to read the whole text.</p>
<p>To judge ${LABEL_SET.length} statements yourself, open <a href="label.html">the labelling page</a> before you read this one, because this page shows the expected verdicts.</p>${cases.join('\n')}`)
page('label.html', `Judge ${LABEL_SET.length} statements`, `<p>Judge each statement only from its Sources.</p><ul>
<li><b>correct</b>: the Sources support every fact it needs, and the link follows from those facts.</li>
<li><b>partially correct</b>: some facts are not in the Sources, or the link needs a step they do not give, or it claims too much.</li>
<li><b>incorrect</b>: a Source contradicts a fact or the link.</li>
<li><b>not addressed</b>: the Sources have none of the facts.</li></ul>${labels.join('\n')}<p><button type="button" id="save">Save my answers as a file</button></p>${LABEL_SCRIPT}`)
for (const { id, license } of dataset.documents) {
  const doc = documents.get(id)
  page(`source-${id}.html`, titleOf(id), `<p class="meta">${escape(license)}</p>${doc?.paragraphs.map((p) => `<p id="${p.id}"><small>${escape(p.section)}</small><br>${escape(p.text)}</p>`).join('\n')}`)
}
console.log(join(out, 'index.html'))
db.$client.close()
rmSync(dir, { recursive: true, force: true })
