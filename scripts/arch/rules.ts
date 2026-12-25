import { z } from 'zod'
import type { FileMetrics } from './analyze.ts'

export type HardRuleId =
  | 'no-anthropic-sdk'
  | 'shared-is-leaf'
  | 'client-server-boundary'
  | 'lib-is-pure'
  | 'extension-boundary'
  | 'no-unsafe-hash-selector'
  | 'no-direct-body-class-mutation'
  | 'no-source-index-internals'
  | 'no-hand-written-stale-guard'

export type RatchetRuleId =
  | 'component-hook-entanglement'
  | 'no-cross-feature-internals'
  | 'anti-shallow-module'

export type RuleId = HardRuleId | RatchetRuleId

export interface Violation {
  rule: RuleId
  hard: boolean
  file: string
  key: string
  detail: string
  value?: number
}

export interface RatchetData {
  maxComponentStatefulHooks: number
  entries: Record<string, number>
}

export interface CheckResult {
  hardViolations: Array<Violation>
  newViolations: Array<Violation>
  regressions: Array<{ violation: Violation; baseline: number }>
  tightenable: Array<{ key: string; baseline: number; current: number | null }>
  nextRatchet: RatchetData
}

export const DEFAULT_MAX_COMPONENT_STATEFUL_HOOKS = 10

const SHARED_COMPONENT_DIRS = new Set(['ui', 'layouts'])

function toKebabCase(name: string): string {
  return name
    .replace(/\.tsx?$/, '')
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
}

const RatchetSchema = z.object({
  maxComponentStatefulHooks: z.number().default(DEFAULT_MAX_COMPONENT_STATEFUL_HOOKS),
  entries: z.record(z.string(), z.number()).default({}),
})

export function parseRatchet(raw: string): RatchetData {
  return RatchetSchema.parse(JSON.parse(raw))
}

function ownerFeatureOf(relPath: string): string | null {
  const sub = /^src\/components\/([^/]+)\//.exec(relPath)
  if (sub) {
    return SHARED_COMPONENT_DIRS.has(sub[1]) ? null : sub[1]
  }
  const top = /^src\/components\/([^/]+)\.tsx?$/.exec(relPath)
  if (top) {
    return toKebabCase(top[1])
  }
  return null
}

function targetFeatureOf(resolvedPath: string): string | null {
  const sub = /^src\/components\/([^/]+)\//.exec(resolvedPath)
  if (!sub || SHARED_COMPONENT_DIRS.has(sub[1])) { return null }
  return sub[1]
}

export function evaluateFitness(
  files: Array<FileMetrics>,
  maxComponentStatefulHooks = DEFAULT_MAX_COMPONENT_STATEFUL_HOOKS,
): Array<Violation> {
  const violations: Array<Violation> = []

  for (const file of files) {
    for (const imp of file.imports) {
      if (imp.specifier === '@anthropic-ai/sdk' || imp.specifier.startsWith('@anthropic-ai/sdk/')) {
        violations.push({
          rule: 'no-anthropic-sdk',
          hard: true,
          file: file.path,
          key: `no-anthropic-sdk:${file.path}`,
          detail: 'Imports @anthropic-ai/sdk (use @anthropic-ai/claude-agent-sdk per AGENTS.md)',
        })
      }

      if (!imp.resolved) { continue }

      if (file.path.startsWith('shared/') && /^(src|server|extension)\//.test(imp.resolved)) {
        violations.push({
          rule: 'shared-is-leaf',
          hard: true,
          file: file.path,
          key: `shared-is-leaf:${file.path}->${imp.resolved}`,
          detail: `shared/ must stay a leaf layer, but imports ${imp.resolved}`,
        })
      }

      if (file.path.startsWith('src/') && imp.resolved.startsWith('server/')) {
        violations.push({
          rule: 'client-server-boundary',
          hard: true,
          file: file.path,
          key: `client-server-boundary:${file.path}->${imp.resolved}`,
          detail: `Client code must not import server module ${imp.resolved}`,
        })
      }

      if (file.path.startsWith('server/') && imp.resolved.startsWith('src/')) {
        violations.push({
          rule: 'client-server-boundary',
          hard: true,
          file: file.path,
          key: `client-server-boundary:${file.path}->${imp.resolved}`,
          detail: `Server code must not import client module ${imp.resolved}`,
        })
      }

      // The extension ships on its own: it shares only shared/ with the app, and the app never loads it.
      const fromExtension = file.path.startsWith('extension/')
      if (
        fromExtension
          ? !imp.resolved.startsWith('extension/') && !imp.resolved.startsWith('shared/')
          : (file.path.startsWith('src/') || file.path.startsWith('server/')) && imp.resolved.startsWith('extension/')
      ) {
        violations.push({
          rule: 'extension-boundary',
          hard: true,
          file: file.path,
          key: `extension-boundary:${file.path}->${imp.resolved}`,
          detail: fromExtension
            ? `extension/ may import only extension/ and shared/, but imports ${imp.resolved}`
            : `App code must not import extension module ${imp.resolved}`,
        })
      }

      if (
        file.path.startsWith('src/lib/') &&
        (imp.resolved.startsWith('src/components/') || imp.resolved === 'src/App.tsx')
      ) {
        violations.push({
          rule: 'lib-is-pure',
          hard: true,
          file: file.path,
          key: `lib-is-pure:${file.path}->${imp.resolved}`,
          detail: `src/lib/ must not depend on UI component ${imp.resolved}`,
        })
      }

      if (
        imp.resolved.startsWith('server/sourceIndex/') &&
        file.path !== 'server/sourceIndex.ts' &&
        !file.path.startsWith('server/sourceIndex/')
      ) {
        violations.push({
          rule: 'no-source-index-internals',
          hard: true,
          file: file.path,
          key: `no-source-index-internals:${file.path}->${imp.resolved}`,
          detail: `Import from server/sourceIndex.ts instead of internal module ${imp.resolved}`,
        })
      }

      const targetFeature = targetFeatureOf(imp.resolved)
      if (targetFeature) {
        const ownerFeature = ownerFeatureOf(file.path)
        if (ownerFeature !== targetFeature) {
          violations.push({
            rule: 'no-cross-feature-internals',
            hard: false,
            file: file.path,
            key: `no-cross-feature-internals:${file.path}->${imp.resolved}`,
            detail: `Reaches into feature internals ${imp.resolved} across feature boundary`,
            value: 1,
          })
        }
      }
    }

    if (file.path.startsWith('src/') && file.unsafeHashSelectors > 0) {
      violations.push({
        rule: 'no-unsafe-hash-selector',
        hard: true,
        file: file.path,
        key: `no-unsafe-hash-selector:${file.path}`,
        detail: `${file.unsafeHashSelectors} querySelector call(s) build \`#\${id}\` from an unescaped id: use getElementById(id) or CSS.escape(id)`,
      })
    }

    if (file.path.startsWith('src/') && !file.path.startsWith('src/hooks/') && file.bodyClassMutations > 0) {
      violations.push({
        rule: 'no-direct-body-class-mutation',
        hard: true,
        file: file.path,
        key: `no-direct-body-class-mutation:${file.path}`,
        detail: `${file.bodyClassMutations} document.body.classList mutation(s) outside src/hooks/: use a shared hook (e.g. useDrag) that removes the class on unmount`,
      })
    }

    if (file.path.startsWith('src/') && file.staleGuards > 0) {
      violations.push({
        rule: 'no-hand-written-stale-guard',
        hard: true,
        file: file.path,
        key: `no-hand-written-stale-guard:${file.path}`,
        detail: `${file.staleGuards} hand-written guard(s) against late async results: use createLatest() from src/lib/latest.ts, which covers success and failure`,
      })
    }

    if (file.path.startsWith('src/') && file.statefulHooks > maxComponentStatefulHooks) {
      violations.push({
        rule: 'component-hook-entanglement',
        hard: false,
        file: file.path,
        key: `component-hook-entanglement:${file.path}`,
        detail: `${file.statefulHooks} stateful hooks (limit ${maxComponentStatefulHooks}): split independent state into deep modules instead of growing a God component or hook`,
        value: file.statefulHooks,
      })
    }

    if (file.isShallowWrapper) {
      violations.push({
        rule: 'anti-shallow-module',
        hard: false,
        file: file.path,
        key: `anti-shallow-module:${file.path}`,
        detail: `Shallow feature submodule (${file.nonBlankLines} non-blank lines, 0 stateful hooks, <=1 export): inline or merge into a deep module`,
        value: 1,
      })
    }
  }

  return violations.sort((a, b) => a.key.localeCompare(b.key))
}

export function compareWithRatchet(violations: Array<Violation>, ratchet: RatchetData): CheckResult {
  const hardViolations: Array<Violation> = []
  const newViolations: Array<Violation> = []
  const regressions: Array<{ violation: Violation; baseline: number }> = []
  const tightenable: Array<{ key: string; baseline: number; current: number | null }> = []

  const seenKeys = new Map<string, number>()

  for (const v of violations) {
    if (v.hard) {
      hardViolations.push(v)
      continue
    }
    const currentValue = v.value ?? 1
    seenKeys.set(v.key, currentValue)

    const baseline = ratchet.entries[v.key]
    if (baseline === undefined) {
      newViolations.push(v)
    } else if (currentValue > baseline) {
      regressions.push({ violation: v, baseline })
    } else if (currentValue < baseline) {
      tightenable.push({ key: v.key, baseline, current: currentValue })
    }
  }

  for (const [key, baseline] of Object.entries(ratchet.entries)) {
    if (!seenKeys.has(key)) {
      tightenable.push({ key, baseline, current: null })
    }
  }

  tightenable.sort((a, b) => a.key.localeCompare(b.key))

  const nextEntries: Record<string, number> = {}
  for (const [key, baseline] of Object.entries(ratchet.entries).sort(([a], [b]) => a.localeCompare(b))) {
    const current = seenKeys.get(key)
    if (current !== undefined) {
      nextEntries[key] = Math.min(baseline, current)
    }
  }

  return {
    hardViolations,
    newViolations,
    regressions,
    tightenable,
    nextRatchet: {
      maxComponentStatefulHooks: ratchet.maxComponentStatefulHooks,
      entries: nextEntries,
    },
  }
}
