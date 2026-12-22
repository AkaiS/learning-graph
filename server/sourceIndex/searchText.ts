import { normalize } from '../../shared/articleText.ts'

/** Bump when searchText or mathTerms output changes, so indexSource re-derives every document. */
export const SEARCH_TEXT_VERSION = 1

const SYMBOL_NAMES = new Map(
  Object.entries({
    α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta',
    ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', ο: 'omicron', π: 'pi',
    ρ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
    Α: 'alpha', Β: 'beta', Γ: 'gamma', Δ: 'delta', Ε: 'epsilon', Ζ: 'zeta', Η: 'eta', Θ: 'theta',
    Ι: 'iota', Κ: 'kappa', Λ: 'lambda', Μ: 'mu', Ν: 'nu', Ξ: 'xi', Ο: 'omicron', Π: 'pi',
    Ρ: 'rho', Σ: 'sigma', Τ: 'tau', Υ: 'upsilon', Φ: 'phi', Χ: 'chi', Ψ: 'psi', Ω: 'omega',
    ħ: 'hbar',
    '∇': 'nabla', '∂': 'partial', '∑': 'sum', '∏': 'product', '∫': 'integral', '∮': 'oint',
    '√': 'sqrt', '∞': 'infinity', '≈': 'approx', '≠': 'neq', '≤': 'leq', '≥': 'geq', '±': 'pm',
    '×': 'times', '·': 'cdot', '⋅': 'cdot', '∝': 'propto', '⊗': 'otimes', '∀': 'forall', '∃': 'exists',
  }),
)
const SYMBOL_RE = new RegExp(`[${[...SYMBOL_NAMES.keys()].join('')}]`, 'gu')
const symbolName = (c: string) => SYMBOL_NAMES.get(c) ?? c

/** LaTeX commands whose name differs from the name searchText gives the same symbol. */
const LATEX_ALIASES = new Map(
  Object.entries({
    varepsilon: 'epsilon', vartheta: 'theta', varphi: 'phi', varpi: 'pi', varrho: 'rho', varsigma: 'sigma',
    int: 'integral', iint: 'integral', iiint: 'integral', prod: 'product', le: 'leq', ge: 'geq', ne: 'neq',
    infty: 'infinity', hslash: 'hbar',
  }),
)

/** LaTeX commands that only shape layout or typeface, so they say nothing a learner would search for. */
const STRUCTURAL_LATEX = new Set([
  'frac', 'dfrac', 'tfrac', 'mathbf', 'mathrm', 'mathit', 'mathcal', 'mathbb', 'mathsf', 'boldsymbol', 'bm',
  'text', 'textbf', 'textit', 'textrm', 'operatorname', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg',
  'displaystyle', 'textstyle', 'begin', 'end', 'quad', 'qquad', 'hat', 'vec', 'bar', 'overline', 'tilde',
  'dot', 'ddot', 'limits', 'mathop',
])

const MATH_SPAN_RE = /\\\((.+?)\\\)|\\\[(.+?)\\\]/gsu
const TOKEN_SPLIT_RE = /[^\p{L}\p{N}]+/u

function fold(text: string): string {
  return text.normalize('NFKC').replaceAll('­', '')
}

const tokensOf = (text: string): Array<string> => text.toLowerCase().split(TOKEN_SPLIT_RE).filter(Boolean)

/**
 * The text FTS5 indexes for a block: NFKC folded (`CO₂` to `CO2`, `ﬁ` to `fi`), soft hyphens
 * removed, and a spoken name after each Greek letter or core operator (`β` to `β beta`).
 */
export function searchText(text: string, label = ''): string {
  const folded = fold(label ? `${text} ${label}` : text)
  return normalize(folded.replaceAll(SYMBOL_RE, (c) => ` ${c} ${symbolName(c)} `))
}

function latexTerms(latex: string): Array<string> {
  const flat = latex
    .replaceAll(SYMBOL_RE, (c) => ` ${symbolName(c)} `)
    .replaceAll(/([_^])\{([^{}]*)\}/gu, (_, op: string, inner: string) => op + inner.replaceAll(/\s+/gu, ''))
    .replaceAll(/\\([A-Za-z]+)/gu, (_, cmd: string) =>
      STRUCTURAL_LATEX.has(cmd) ? ' ' : ` ${LATEX_ALIASES.get(cmd) ?? cmd} `,
    )
    .replaceAll(/[{}]/gu, ' ')
    .replaceAll(/([\p{L}\p{N}]+)\s*[_^]\s*([\p{L}\p{N}]+)/gu, '$1$2')
  return tokensOf(flat)
}

/**
 * Math in a block as searchable words: LaTeX inside `\(...\)` or `\[...\]` with layout commands
 * dropped and subscripts flattened (`\mathbf{E}_0` to `e0`), plus the names of bare Unicode
 * Greek letters and operators. Space-separated, lowercase, each term once.
 */
export function mathTerms(text: string): string {
  const folded = fold(text)
  const terms: Array<string> = []
  const prose = folded.replaceAll(MATH_SPAN_RE, (_, inline?: string, display?: string) => {
    terms.push(...latexTerms(inline ?? display ?? ''))
    return ' '
  })
  for (const c of prose.match(SYMBOL_RE) ?? []) { terms.push(symbolName(c)) }
  return [...new Set(terms)].join(' ')
}

const STOPWORDS = new Set([
  'a', 'about', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'do', 'does', 'for', 'from', 'how', 'i', 'if',
  'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 's', 'so', 't', 'that', 'the', 'their', 'then', 'there',
  'these', 'this', 'to', 'was', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
])
const MAX_QUERY_TOKENS = 24

const literal = (text: string): string => `"${text.replaceAll('"', '""')}"`

/** An FTS5 MATCH expression built only from double-quoted literals, so no user text reads as FTS5 syntax. */
export interface FtsQuery {
  /** Every phrase AND-ed, then any one token. */
  match: string
  /** Every phrase and token OR-ed, for when `match` finds nothing. */
  relaxed: string
  /** The bare tokens, lowercase, for unknown-term feedback. */
  terms: Array<string>
}

/**
 * Turns a learner's or agent's query into FTS5 MATCH text. Quoted spans become phrases; the
 * rest becomes tokens with stopwords dropped. A trailing `*` makes the last token a prefix.
 * Returns null when nothing searchable is left.
 */
export function toMatch(query: string): FtsQuery | null {
  const phrases: Array<string> = []
  const rest = query.replaceAll(/"([^"]*)"/gu, (_, inner: string) => {
    const words = tokensOf(searchText(inner))
    if (words.length > 0) { phrases.push(words.join(' ')) }
    return ' '
  })
  const prefix = /[\p{L}\p{N}]\*\s*$/u.test(rest)
  const all = [...new Set(tokensOf(searchText(rest.replaceAll('"', ' '))))]
  const content = all.filter((t) => !STOPWORDS.has(t))
  const kept = content.length > 0 ? content : all
  const terms = (kept.length <= 3 ? kept : kept.filter((t) => t.length > 1)).slice(0, MAX_QUERY_TOKENS)
  if (phrases.length === 0 && terms.length === 0) { return null }

  const tokenLiterals = terms.map(literal)
  if (prefix && tokenLiterals.length > 0 && terms.at(-1) === all.at(-1)) {
    tokenLiterals[tokenLiterals.length - 1] += '*'
  }
  const phraseLiterals = phrases.map(literal)
  const anyToken = tokenLiterals.length > 1 ? `(${tokenLiterals.join(' OR ')})` : tokenLiterals.join('')
  const match = [...phraseLiterals, ...(anyToken ? [anyToken] : [])].join(' AND ')
  const relaxed = [...phraseLiterals, ...tokenLiterals].join(' OR ')
  return { match, relaxed, terms }
}
