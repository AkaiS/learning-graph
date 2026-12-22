import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, it } from 'node:test'
import { AbortError as SdkAbortError } from '@anthropic-ai/claude-agent-sdk'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { AgentLimiter, agentLimiter, AgentTimeoutError, createAbortError, DEFAULT_MAX_CONCURRENCY, isAbortError } from './agentLimiter.ts'
import { askAgentWithUsage } from './judge.ts'

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeFakeSpawnedProcess(onKill: () => void): SpawnedProcess {
  const emitter = new EventEmitter()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  let killed = false
  const finish = (code: number | null, signal: NodeJS.Signals | null) => {
    if (killed) { return }
    killed = true
    onKill()
    stdout.end()
    emitter.emit('exit', code, signal)
  }
  stdin.on('finish', () => finish(0, null))
  return {
    stdin,
    stdout,
    get killed() {
      return killed
    },
    get exitCode() {
      return killed ? 0 : null
    },
    kill(signal: NodeJS.Signals) {
      finish(null, signal)
      return true
    },
    on: emitter.on.bind(emitter),
    once: emitter.once.bind(emitter),
    off: emitter.off.bind(emitter),
  }
}

void describe('AgentLimiter', () => {
  void it('defaults to concurrency 5', () => {
    assert.equal(DEFAULT_MAX_CONCURRENCY, 5)
    assert.equal(new AgentLimiter().stats().maxConcurrency, 5)
  })

  void it('enforces maxConcurrency, prioritizes interactive over background, and promotes queued background tasks', async () => {
    const limiter = new AgentLimiter(2)
    let active = 0
    let peakActive = 0
    const started: Array<string> = []
    const gates = new Map<string, ReturnType<typeof deferred<void>>>()

    const enqueue = (name: string, priority: 'interactive' | 'background') => {
      const gate = deferred()
      gates.set(name, gate)
      return limiter.schedule(
        async () => {
          active++
          peakActive = Math.max(peakActive, active)
          started.push(name)
          try {
            await gate.promise
            return name
          } finally {
            active--
          }
        },
        { priority },
      )
    }

    const s1 = enqueue('slot1', 'background')
    const s2 = enqueue('slot2', 'background')
    const bg1 = enqueue('bg1', 'background')
    const bg2 = enqueue('bg2', 'background')
    const bg3 = enqueue('bg3-promoted', 'background')
    const inter = enqueue('interactive', 'interactive')

    assert.deepEqual(limiter.stats(), {
      maxConcurrency: 2,
      active: 2,
      queued: 4,
      queuedInteractive: 1,
      queuedBackground: 3,
    })

    bg3.promote('interactive')
    assert.equal(limiter.stats().queuedInteractive, 2)
    assert.equal(limiter.stats().queuedBackground, 2)

    gates.get('slot1')?.resolve()
    gates.get('slot2')?.resolve()
    await Promise.all([s1.promise, s2.promise])

    assert.deepEqual(started, ['slot1', 'slot2', 'interactive', 'bg3-promoted'])

    gates.get('interactive')?.resolve()
    gates.get('bg3-promoted')?.resolve()
    await Promise.all([inter.promise, bg3.promise])

    gates.get('bg1')?.resolve()
    gates.get('bg2')?.resolve()
    await Promise.all([bg1.promise, bg2.promise])

    assert.equal(peakActive, 2)
    assert.deepEqual(started, ['slot1', 'slot2', 'interactive', 'bg3-promoted', 'bg1', 'bg2'])
    assert.equal(limiter.stats().active, 0)
    assert.equal(limiter.stats().queued, 0)
  })

  void it('rejects pre-aborted and queued-aborted tasks without running work or acquiring a slot', async () => {
    const limiter = new AgentLimiter(1)
    let ranPreAborted = false
    let ranQueuedAborted = false

    const preAc = new AbortController()
    preAc.abort('already cancelled')
    await assert.rejects(
      limiter.schedule(
        async () => {
          ranPreAborted = true
        },
        { signal: preAc.signal },
      ).promise,
      (err: unknown) => isAbortError(err),
    )
    assert.equal(ranPreAborted, false)

    const blockerGate = deferred()
    const blocker = limiter.schedule(async () => {
      await blockerGate.promise
    })

    const queuedAc = new AbortController()
    const queued = limiter.schedule(
      async () => {
        ranQueuedAborted = true
      },
      { priority: 'background', signal: queuedAc.signal },
    )
    assert.equal(limiter.stats().queued, 1)

    queuedAc.abort('stale')
    await assert.rejects(queued.promise, (err: unknown) => isAbortError(err))
    assert.equal(limiter.stats().queued, 0)

    blockerGate.resolve()
    await blocker.promise
    assert.equal(ranQueuedAborted, false)
  })

  void it('holds the slot of an aborted running task until its cleanup finishes', async () => {
    const limiter = new AgentLimiter(1)
    let liveProcs = 0
    let maxLiveProcs = 0
    const cleanupGate = deferred()
    const abortObserved = deferred()

    const ac = new AbortController()
    const first = limiter.schedule(
      async (signal) => {
        liveProcs++
        maxLiveProcs = Math.max(maxLiveProcs, liveProcs)
        try {
          await new Promise<void>((_, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                abortObserved.resolve()
                void cleanupGate.promise.then(() => reject(createAbortError(signal.reason)))
              },
              { once: true },
            )
          })
        } finally {
          liveProcs--
        }
      },
      { signal: ac.signal },
    )

    let secondStarted = false
    const second = limiter.schedule(async () => {
      secondStarted = true
      liveProcs++
      maxLiveProcs = Math.max(maxLiveProcs, liveProcs)
      liveProcs--
      return 'done'
    })

    ac.abort('cancel running')
    await abortObserved.promise
    assert.equal(secondStarted, false)
    assert.equal(limiter.stats().active, 1)

    cleanupGate.resolve()
    await assert.rejects(first.promise, (err: unknown) => isAbortError(err))
    assert.equal(await second.promise, 'done')
    assert.equal(maxLiveProcs, 1)
    assert.equal(limiter.stats().active, 0)
  })

  void it('abortAll cancels both active and queued tasks', async () => {
    const limiter = new AgentLimiter(1)
    const active = limiter.schedule(
      (signal) =>
        new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => reject(createAbortError(signal.reason)), { once: true })
        }),
    )
    const queued = limiter.schedule(async () => 'never')
    assert.equal(limiter.stats().active, 1)
    assert.equal(limiter.stats().queued, 1)

    limiter.abortAll('shutdown')
    await assert.rejects(active.promise, (err: unknown) => isAbortError(err))
    await assert.rejects(queued.promise, (err: unknown) => isAbortError(err))
    assert.equal(limiter.stats().active, 0)
    assert.equal(limiter.stats().queued, 0)
  })

  void it('times out a hung run, frees its slot for the queue, and reports a timeout rather than an abort', async () => {
    const limiter = new AgentLimiter(1, 50)
    const hung = limiter.schedule(
      (signal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(createAbortError(signal.reason)), { once: true })
      }),
    )
    const next = limiter.schedule(async () => 'ran', { timeoutMs: 10_000 })

    await assert.rejects(hung.promise, (err: unknown) => err instanceof AgentTimeoutError && !isAbortError(err))
    assert.equal(await next.promise, 'ran')
    assert.equal(limiter.stats().active, 0)
  })

  void it('isAbortError recognizes SDK, custom, and DOMException abort errors', () => {
    assert.equal(isAbortError(new SdkAbortError('sdk abort')), true)
    assert.equal(isAbortError(createAbortError('custom')), true)
    assert.equal(isAbortError(new DOMException('aborted', 'AbortError')), true)
    assert.equal(isAbortError(new Error('normal')), false)
  })
})

void describe('askAgentWithUsage abort integration', () => {
  const schema = z.object({ ok: z.boolean() })

  void it('does not spawn a subprocess when given a pre-aborted signal', async () => {
    let spawnCount = 0
    const ac = new AbortController()
    ac.abort('pre-aborted')

    await assert.rejects(
      askAgentWithUsage('sys', schema, 'hello', 'sonnet', {
        signal: ac.signal,
        spawnClaudeCodeProcess: () => {
          spawnCount++
          return makeFakeSpawnedProcess(() => {})
        },
      }),
      (err: unknown) => isAbortError(err),
    )
    assert.equal(spawnCount, 0)
    assert.equal(agentLimiter.stats().active, 0)
  })

  void it('kills the spawned subprocess on mid-flight abort and releases the limiter slot', async () => {
    let spawnCount = 0
    let killCount = 0
    const spawned = deferred()
    const ac = new AbortController()

    const runPromise = askAgentWithUsage('sys', schema, 'hello', 'sonnet', {
      signal: ac.signal,
      spawnClaudeCodeProcess: () => {
        spawnCount++
        spawned.resolve()
        return makeFakeSpawnedProcess(() => {
          killCount++
        })
      },
    })

    await spawned.promise
    assert.equal(spawnCount, 1)
    assert.equal(agentLimiter.stats().active, 1)

    ac.abort('client disconnected')
    await assert.rejects(runPromise, (err: unknown) => isAbortError(err))
    assert.equal(killCount, 1)
    assert.equal(agentLimiter.stats().active, 0)
  })

  void it('starts the agent without the account MCP connectors', async () => {
    let spawnArgs: Array<string> = []
    const ac = new AbortController()
    await assert.rejects(
      askAgentWithUsage('sys', schema, 'hello', 'sonnet', {
        signal: ac.signal,
        spawnClaudeCodeProcess: ({ args }) => {
          spawnArgs = args
          ac.abort('args captured')
          return makeFakeSpawnedProcess(() => {})
        },
      }),
      (err: unknown) => isAbortError(err),
    )
    assert.ok(spawnArgs.includes('--strict-mcp-config'), spawnArgs.join(' '))
  })

  void it('kills a hung subprocess when the call times out and releases the limiter slot', async () => {
    let killCount = 0
    await assert.rejects(
      askAgentWithUsage('sys', schema, 'hello', 'sonnet', {
        timeoutMs: 50,
        spawnClaudeCodeProcess: () => makeFakeSpawnedProcess(() => {
          killCount++
        }),
      }),
      (err: unknown) => err instanceof AgentTimeoutError,
    )
    assert.equal(killCount, 1)
    assert.equal(agentLimiter.stats().active, 0)
  })
})
