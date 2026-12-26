import fs from 'node:fs'
import path from 'node:path'

export interface ImportRef {
  specifier: string
  resolved: string | null
  typeOnly: boolean
}

export interface FileMetrics {
  path: string
  nonBlankLines: number
  imports: Array<ImportRef>
  statefulHooks: number
  hookCounts: Record<string, number>
  exportedValues: number
  isFeatureSubmodule: boolean
  isShallowWrapper: boolean
  // querySelector(All) calls whose selector is `#` plus an unescaped dynamic id.
  unsafeHashSelectors: number
  bodyClassMutations: number
  staleGuards: number
}

const STATEFUL_HOOKS = ['useState', 'useRef', 'useEffect', 'useLayoutEffect', 'useReducer'] as const
const TRACKED_ROOTS = ['src', 'server', 'shared', 'extension']
const EXTENSIONS = ['.ts', '.tsx']

export function collectSourceFiles(rootDir: string): Array<string> {
  const results: Array<string> = []

  function walk(dir: string) {
    if (!fs.existsSync(dir)) { return }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const rel = path.relative(rootDir, full).split(path.sep).join('/')
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || rel === 'src/components/ui') {
          continue
        }
        walk(full)
        continue
      }
      if (!EXTENSIONS.some((ext) => entry.name.endsWith(ext))) { continue }
      if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx') || entry.name.endsWith('.d.ts')) {
        continue
      }
      results.push(rel)
    }
  }

  for (const root of TRACKED_ROOTS) {
    walk(path.join(rootDir, root))
  }
  return results.sort()
}

export function resolveImport(rootDir: string, fromFile: string, specifier: string): string | null {
  let candidateBase: string
  if (specifier.startsWith('@/')) {
    candidateBase = path.join(rootDir, 'src', specifier.slice(2))
  } else if (specifier.startsWith('.')) {
    candidateBase = path.resolve(rootDir, path.dirname(fromFile), specifier)
  } else {
    return null
  }

  const stripped = candidateBase.replace(/\.(ts|tsx|js|jsx|mjs)$/, '')
  const candidates = [
    candidateBase,
    `${stripped}.ts`,
    `${stripped}.tsx`,
    path.join(stripped, 'index.ts'),
    path.join(stripped, 'index.tsx'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.relative(rootDir, candidate).split(path.sep).join('/')
    }
  }
  return path.relative(rootDir, candidateBase).split(path.sep).join('/')
}

function stripCommentsAndStrings(source: string, keepStrings: boolean): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') { i++ }
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') { out += '\n' }
        i++
      }
      i += 2
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch
      let lit = ch
      i++
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < source.length) {
          lit += source[i] + source[i + 1]
          i += 2
          continue
        }
        lit += source[i]
        i++
      }
      if (i < source.length) {
        lit += source[i]
        i++
      }
      out += keepStrings ? lit : `${quote}${quote}`
      continue
    }
    out += ch
    i++
  }
  return out
}

const HASH_TEMPLATE = /\bquerySelector(?:All)?\s*(?:<[^>()]*>)?\s*\(\s*`(#[^`]*)`/g
const HASH_CONCAT = /\bquerySelector(?:All)?\s*(?:<[^>()]*>)?\s*\(\s*(['"])#[^'"\n]*\1\s*\+(?!\s*CSS\.escape\()/g
// `let cancelled = false`, `let seq = 0`, `fetchSeqRef.current`: the flags and counters createLatest() replaced.
const STALE_GUARD =
  /\blet\s+(?:cancell?ed|stale|ignore|alive|live|mounted|seq)\s*=\s*(?:true|false|0)\b|\b(?:seq|\w+Seq)(?:Ref)?\.current\b/g
const BODY_CLASS_MUTATION = /\bdocument\.body\.classList\.(?:add|remove|toggle)\s*\(/g

// `#${id}` breaks on ids with CSS metacharacters; each interpolation must be CSS.escape(...).
function countUnsafeHashSelectors(text: string): number {
  let count = 0
  for (const m of text.matchAll(HASH_TEMPLATE)) {
    const interpolations = m[1].split('${').slice(1)
    if (interpolations.some((rest) => !/^\s*CSS\.escape\(/.test(rest))) { count++ }
  }
  return count + (text.match(HASH_CONCAT)?.length ?? 0)
}

export function analyzeSource(rootDir: string, relPath: string, sourceText: string): FileMetrics {
  const noComments = stripCommentsAndStrings(sourceText, true)
  const codeOnly = stripCommentsAndStrings(sourceText, false)

  const imports: Array<ImportRef> = []
  const importRegex = /(?:^|\n)\s*(import|export)\s+(type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g
  let match: RegExpExecArray | null
  while ((match = importRegex.exec(noComments)) !== null) {
    const typeOnly = Boolean(match[2])
    const specifier = match[3]
    imports.push({
      specifier,
      resolved: resolveImport(rootDir, relPath, specifier),
      typeOnly,
    })
  }

  const hookCounts: Record<string, number> = {}
  let statefulHooks = 0
  for (const hook of STATEFUL_HOOKS) {
    // Stops at the opening `<`: a regex cannot match nested type arguments such as useState<Array<T>>().
    const re = new RegExp(`(?<!function\\s)\\b${hook}\\s*[<(]`, 'g')
    const count = codeOnly.match(re)?.length ?? 0
    if (count > 0) {
      hookCounts[hook] = count
      statefulHooks += count
    }
  }

  const exportValueMatches =
    codeOnly.match(/(?:^|\n)\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class)\b/g)?.length ?? 0
  const exportListMatches =
    codeOnly.match(/(?:^|\n)\s*export\s+(?!type\b)\{/g)?.length ?? 0
  const exportedValues = exportValueMatches + exportListMatches

  const nonBlankLines = noComments.split('\n').filter((line) => line.trim().length > 0).length
  const nonImportLines = noComments
    .split('\n')
    .filter((line) => {
      const t = line.trim()
      return t.length > 0 && !t.startsWith('import ') && !t.startsWith('from ')
    }).length

  const isFeatureSubmodule = /^src\/components\/[^/]+\/.+\.(ts|tsx)$/.test(relPath)
  const isShallowWrapper =
    isFeatureSubmodule &&
    nonBlankLines < 25 &&
    nonImportLines < 18 &&
    statefulHooks === 0 &&
    exportedValues <= 1

  return {
    path: relPath,
    nonBlankLines,
    imports,
    statefulHooks,
    hookCounts,
    exportedValues,
    isFeatureSubmodule,
    isShallowWrapper,
    unsafeHashSelectors: countUnsafeHashSelectors(noComments),
    bodyClassMutations: codeOnly.match(BODY_CLASS_MUTATION)?.length ?? 0,
    staleGuards: codeOnly.match(STALE_GUARD)?.length ?? 0,
  }
}

export function analyzeRepo(rootDir: string): Array<FileMetrics> {
  return collectSourceFiles(rootDir).map((relPath) => {
    const text = fs.readFileSync(path.join(rootDir, relPath), 'utf8')
    return analyzeSource(rootDir, relPath, text)
  })
}
