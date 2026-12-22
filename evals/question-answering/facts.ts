// The deterministic answer check: required facts as regexes over an answer reduced to plain text.

/** Macros with a unicode spelling. Any other macro keeps its bare name, as `\ln` does. */
const SYMBOLS = new Map([
  ['alpha', 'α'], ['beta', 'β'], ['gamma', 'γ'], ['delta', 'δ'], ['epsilon', 'ε'], ['varepsilon', 'ε'], ['eta', 'η'], ['kappa', 'κ'], ['lambda', 'λ'],
  ['mu', 'μ'], ['pi', 'π'], ['rho', 'ρ'], ['sigma', 'σ'], ['phi', 'φ'], ['omega', 'ω'], ['Delta', 'Δ'], ['Phi', 'Φ'], ['Omega', 'Ω'],
  ['times', '×'], ['cdot', '·'], ['approx', '≈'], ['nabla', '∇'], ['quad', ' '], ['qquad', ' '],
])
/** Macros that only style or size what follows them. */
const STYLE = new Set(['mathrm', 'mathbf', 'mathit', 'mathcal', 'text', 'textbf', 'operatorname', 'vec', 'boldsymbol', 'left', 'right', 'displaystyle'])

/**
 * An answer as plain text, so one regex covers LaTeX, unicode, and ASCII spellings:
 * `\(\frac{1}{\sqrt{\mu_0\varepsilon_0}}\)` and `1/√(μ₀ε₀)` become `1/sqrt(μ0ε0)`, and `1,361 W/m²` becomes `1361 W/m2`.
 */
export function plain(answer: string): string {
  let text = answer
    .normalize('NFKC')
    .replaceAll(/\\[()[\]]|\*\*|\$/gu, '')
    .replaceAll(/\\[,;:! ]|~/gu, ' ')
    .replaceAll(/\\[dt]?frac(?![A-Za-z])/gu, '@frac')
    .replaceAll(/\\([A-Za-z]+)/gu, (_, name: string) => (STYLE.has(name) ? '' : (SYMBOLS.get(name) ?? name)))
    .replaceAll('√', 'sqrt')
    .replaceAll(/[\u2010-\u2015\u2212]/gu, '-')
    .replaceAll(/[\u2018\u2019]/gu, "'")
  // Innermost braces first, so a root inside a fraction resolves before the fraction does.
  for (let before = ''; before !== text; ) {
    before = text
    text = text
      .replaceAll(/@frac\{([^{}]*)\}\{([^{}]*)\}/gu, '$1/$2')
      .replaceAll(/sqrt\{([^{}]*)\}/gu, 'sqrt($1)')
      .replaceAll(/(?<!sqrt|@frac|\})\{([^{}]*)\}/gu, '$1')
  }
  return text
    .replaceAll('_', '')
    .replaceAll(/(?<=\d),(?=\d{3}(?!\d))/gu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
}

/** The indexes of the required facts that no accepted regex finds in the answer. */
export function missingFacts(answer: string, facts: Array<Array<string>>): Array<number> {
  const text = plain(answer)
  return facts.flatMap((alternatives, i) => (alternatives.some((source) => new RegExp(source, 'iu').test(text)) ? [] : [i]))
}
