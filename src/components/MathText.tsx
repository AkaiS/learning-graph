import katex from 'katex'
import { Fragment, useMemo } from 'react'

// Text with LaTeX math rendered by KaTeX. Recognized delimiters:
// \( ... \) and $ ... $ inline, \[ ... \] and $$ ... $$ for display math.
// Judge passages carry article math as \( ... \) and \[ ... \] (server/articleText.ts).
// A single $ only opens math when the next character is not a space, and only
// closes it when the previous character is not a space and no digit follows,
// so "costs $5 and $10" stays plain text.
export function MathText({ text }: { text: string }) {
  const parts = useMemo(() => splitMath(text), [text])
  return (
    <>
      {parts.map((p, i) =>
        p.kind === 'text' ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          <span
            key={i}
            className={p.display ? 'lg-math lg-math-display' : 'lg-math'}
            dangerouslySetInnerHTML={{
              __html: katex.renderToString(p.latex, { displayMode: p.display, throwOnError: false }),
            }}
          />
        ),
      )}
    </>
  )
}

type Part = { kind: 'text'; text: string } | { kind: 'math'; latex: string; display: boolean }

const MATH = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\$(?!\s)((?:[^$\\]|\\.)+?)(?<!\s)\$(?!\d)/g

export function splitMath(text: string): Array<Part> {
  const parts: Array<Part> = []
  let last = 0
  for (const m of text.matchAll(MATH)) {
    if (m.index > last) { parts.push({ kind: 'text', text: text.slice(last, m.index) }) }
    const [, inlineParen, displayBracket, displayDollar, inlineDollar] = m
    if (inlineParen !== undefined) { parts.push({ kind: 'math', latex: inlineParen, display: false }) }
    else if (displayBracket !== undefined) { parts.push({ kind: 'math', latex: displayBracket, display: true }) }
    else if (displayDollar !== undefined) { parts.push({ kind: 'math', latex: displayDollar, display: true }) }
    else { parts.push({ kind: 'math', latex: inlineDollar, display: false }) }
    last = m.index + m[0].length
  }
  if (last < text.length) { parts.push({ kind: 'text', text: text.slice(last) }) }
  return parts
}
