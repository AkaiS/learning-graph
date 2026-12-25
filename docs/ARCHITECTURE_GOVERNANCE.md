# Supervisory Architectural Governance

This codebase is largely agent-authored. Rather than reading every diff or imposing a naive file-length cap (which invites Goodhart's Law and shallow wrapper proliferation), architectural quality is maintained through a two-part loop:

1. **Periodic acceptance sampling** of high-churn hotspots (`npm run arch:sample`).
2. **Harness engineering** that encodes hard boundaries and structural tripwires (`npm run arch:check`) plus concise design rules in `AGENTS.md`.

## 1. Acceptance Sampling (Finding Broken Windows)

Run the sampler periodically (e.g., weekly or after a feature wave):

```bash
npm run arch:sample
```

The sampler ranks source files by `git churn × structural complexity` (stateful hooks + internal import fan-out), not raw line count. High-churn, high-entanglement files are where architectural drift compounds fastest because agents imitate the code they touch most often.

Pick the top unrefactored hotspot and ask three questions:

1. **Responsibility mixing:** Does this file juggle multiple independent state machines, timers, or DOM lifecycles?
2. **Deep-module split:** Would extracting cohesive submodules (each hiding real state, async races, or DOM complexity behind a narrow interface) reduce reader load?
3. **Imitation risk:** Is there a broken window (e.g., cross-feature internal import, duplicated desktop/mobile handlers, or ad-hoc persistence) that future agents will copy?

## 2. Feature Structure Rules

Rather than enshrining permanent file names as "golden paths" in a fast-moving codebase, the codebase as a whole should converge on three structural rules:

- **Thin coordinator shell:** Top-level feature components (`<Feature>.tsx`) own layout and wire submodules together.
- **Deep submodules:** Feature submodules (`src/components/<feature>/`) each own a complete lifecycle (async fetch + race cancellation + scroll persistence, or DOM passage matching) behind a narrow interface, without threading refs across sibling hooks.
- **No shallow wrappers:** Do not split a file into tiny pass-through components just to satisfy a metric. A pure declarative view with 250 lines and 2 hooks is fine; a tangled coordinator juggling unrelated state machines is not.

Before refactoring a hotspot:
1. Pin current behavior (unit tests + the matching journey in `.agents/skills/verify-learning-graph/`).
2. Refactor without changing external exports or behavior.
3. Verify on the real running app, not just `tsc`.

## 3. Hard Boundaries vs. Structural Tripwires

Run the architectural check on every change:

```bash
npm run arch:check
```

### Hard boundaries (zero tolerance)

These are actual architectural invariants, not heuristics:

- `no-anthropic-sdk`: Never import `@anthropic-ai/sdk` (use `@anthropic-ai/claude-agent-sdk`).
- `shared-is-leaf`: `shared/` never imports from `src/` or `server/`.
- `client-server-boundary`: `src/` and `server/` never import each other directly.
- `lib-is-pure`: `src/lib/` never imports from `src/components/` or `src/App.tsx`.
- `no-hand-written-stale-guard`: code under `src/` never writes its own `let cancelled` flag or `seq` counter to ignore late async results. Use `createLatest()` from `src/lib/latest.ts`.

### Structural tripwires & ratchets (`scripts/arch-ratchet.json`)

Structural metrics are **tripwires**, not definitions of depth. Crossing a threshold means "stop and verify that this shape actually earns its complexity," not "shatter the file until the number drops." Once a case is reviewed and accepted, `scripts/arch-ratchet.json` holds it at its accepted level so any further growth triggers a fresh review.

- `component-hook-entanglement`: Flags components (`.tsx`) and hooks (`.ts`) under `src/` with more than 10 stateful hooks (`useState`, `useRef`, `useEffect`, `useLayoutEffect`, `useReducer`). Existing accepted hotspots are ratcheted at their current count so they cannot grow silently.
- `no-cross-feature-internals`: Flags code outside a feature (`<Feature>.tsx` or `src/components/<feature>/`) reaching into another feature's subfolder. Promote shared state or helpers to `src/hooks/`, `src/lib/`, `src/components/ui/`, `src/components/layouts/`, or `shared/`.
- `anti-shallow-module`: Flags feature submodules under `src/components/<feature>/` that look like tiny pass-through wrappers (< 25 non-blank lines, 0 stateful hooks, ≤ 1 export).

### Tightening the ratchet

After refactoring a ratcheted hotspot, lock in the improvement so drift cannot return:

```bash
npm run arch:check -- --tighten
```

`--tighten` only lowers or removes resolved entries in `scripts/arch-ratchet.json`; it never raises a ceiling.
