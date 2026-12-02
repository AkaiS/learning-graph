import { AbortError as SdkAbortError } from '@anthropic-ai/claude-agent-sdk'

export const DEFAULT_MAX_CONCURRENCY = 5
// Wall-clock cap on one run once it holds a slot. The slowest askAgent span in 14 days of
// Logfire data (353 calls, Nov 2026) took 94 s, so 5 minutes only trips on a hung subprocess.
export const DEFAULT_RUN_TIMEOUT_MS = 5 * 60_000

export type AgentPriority = 'interactive' | 'background'

export interface LimiterRunMeta {
  queueWaitMs: number
  priority: AgentPriority
}

export interface ScheduleOptions {
  priority?: AgentPriority
  signal?: AbortSignal
  timeoutMs?: number
}

export interface ScheduledTask<T> {
  promise: Promise<T>
  promote: (priority?: AgentPriority) => void
}

export interface LimiterStats {
  maxConcurrency: number
  active: number
  queued: number
  queuedInteractive: number
  queuedBackground: number
}

function parseMaxConcurrency(raw = process.env.CLAUDE_MAX_CONCURRENCY): number {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_MAX_CONCURRENCY
}

function parseRunTimeoutMs(raw = process.env.CLAUDE_RUN_TIMEOUT_MS): number {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_RUN_TIMEOUT_MS
}

// Not an AbortError: callers treat AbortError as a cancel and drop it silently, but a timeout is a failure.
export class AgentTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Claude call timed out after ${Math.round(timeoutMs / 1000)}s`)
    this.name = 'AgentTimeoutError'
  }
}

export function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === 'AbortError') { return reason }
  const message = typeof reason === 'string' && reason ? reason : 'The operation was aborted'
  const err = new Error(message, reason !== undefined ? { cause: reason } : undefined)
  err.name = 'AbortError'
  return err
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof SdkAbortError) { return true }
  if (err instanceof Error && err.name === 'AbortError') { return true }
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError'
}

interface QueueEntry {
  priority: AgentPriority
  enqueuedAt: number
  externalSignal?: AbortSignal
  timeoutMs: number
  onQueuedAbort?: () => void
  settled: boolean
  started: boolean
  reject: (err: unknown) => void
  run: (signal: AbortSignal, meta: LimiterRunMeta) => Promise<void>
}

export class AgentLimiter {
  private maxConcurrency: number
  private runTimeoutMs: number
  private active = 0
  private interactiveQueue: Array<QueueEntry> = []
  private backgroundQueue: Array<QueueEntry> = []
  private activeControllers = new Set<AbortController>()

  constructor(maxConcurrency = parseMaxConcurrency(), runTimeoutMs = parseRunTimeoutMs()) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new RangeError(`maxConcurrency must be a positive integer, got ${maxConcurrency}`)
    }
    this.maxConcurrency = maxConcurrency
    this.runTimeoutMs = runTimeoutMs
  }

  configure(maxConcurrency: number): void {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new RangeError(`maxConcurrency must be a positive integer, got ${maxConcurrency}`)
    }
    this.maxConcurrency = maxConcurrency
    this.drain()
  }

  stats(): LimiterStats {
    return {
      maxConcurrency: this.maxConcurrency,
      active: this.active,
      queued: this.interactiveQueue.length + this.backgroundQueue.length,
      queuedInteractive: this.interactiveQueue.length,
      queuedBackground: this.backgroundQueue.length,
    }
  }

  schedule<T>(
    fn: (signal: AbortSignal, meta: LimiterRunMeta) => Promise<T>,
    options?: ScheduleOptions,
  ): ScheduledTask<T> {
    const externalSignal = options?.signal
    if (externalSignal?.aborted) {
      return {
        promise: Promise.reject(createAbortError(externalSignal.reason)),
        promote: () => {},
      }
    }

    let resolvePromise!: (value: T) => void
    let rejectPromise!: (err: unknown) => void
    const promise = new Promise<T>((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })

    const entry: QueueEntry = {
      priority: options?.priority ?? 'interactive',
      enqueuedAt: Date.now(),
      externalSignal,
      timeoutMs: options?.timeoutMs ?? this.runTimeoutMs,
      settled: false,
      started: false,
      reject: rejectPromise,
      run: async (runSignal, meta) => {
        try {
          const result = await fn(runSignal, meta)
          entry.settled = true
          resolvePromise(result)
        } catch (error) {
          entry.settled = true
          // fn sees the timeout as an abort; report it as the timeout it was.
          rejectPromise(runSignal.reason instanceof AgentTimeoutError ? runSignal.reason : error)
        }
      },
    }

    if (externalSignal) {
      const onAbort = () => {
        if (entry.started || entry.settled) { return }
        entry.settled = true
        this.removeFromQueues(entry)
        externalSignal.removeEventListener('abort', onAbort)
        rejectPromise(createAbortError(externalSignal.reason))
      }
      entry.onQueuedAbort = onAbort
      externalSignal.addEventListener('abort', onAbort, { once: true })
    }

    if (entry.priority === 'interactive') { this.interactiveQueue.push(entry) }
    else { this.backgroundQueue.push(entry) }

    const promote = (nextPriority: AgentPriority = 'interactive') => {
      if (nextPriority !== 'interactive' || entry.priority === 'interactive' || entry.started || entry.settled) {
        return
      }
      const idx = this.backgroundQueue.indexOf(entry)
      if (idx === -1) { return }
      this.backgroundQueue.splice(idx, 1)
      entry.priority = 'interactive'
      this.interactiveQueue.push(entry)
      this.drain()
    }

    this.drain()
    return { promise, promote }
  }

  abortAll(reason = 'Server shutting down'): void {
    const err = createAbortError(reason)
    for (const queue of [this.interactiveQueue, this.backgroundQueue]) {
      while (queue.length > 0) {
        const entry = queue.shift()
        if (!entry || entry.settled) { continue }
        entry.settled = true
        if (entry.externalSignal && entry.onQueuedAbort) {
          entry.externalSignal.removeEventListener('abort', entry.onQueuedAbort)
        }
        entry.reject(err)
      }
    }
    for (const controller of this.activeControllers) {
      if (!controller.signal.aborted) { controller.abort(reason) }
    }
  }

  private removeFromQueues(entry: QueueEntry): void {
    for (const queue of [this.interactiveQueue, this.backgroundQueue]) {
      const idx = queue.indexOf(entry)
      if (idx !== -1) {
        queue.splice(idx, 1)
        return
      }
    }
  }

  private drain(): void {
    while (this.active < this.maxConcurrency) {
      const entry = this.interactiveQueue.shift() ?? this.backgroundQueue.shift()
      if (!entry) { return }
      if (entry.settled) { continue }
      if (entry.externalSignal && entry.onQueuedAbort) {
        entry.externalSignal.removeEventListener('abort', entry.onQueuedAbort)
      }
      if (entry.externalSignal?.aborted) {
        entry.settled = true
        entry.reject(createAbortError(entry.externalSignal.reason))
        continue
      }

      entry.started = true
      this.active++
      const queueWaitMs = Date.now() - entry.enqueuedAt
      const runController = new AbortController()
      this.activeControllers.add(runController)

      const forwardAbort = () => {
        if (!runController.signal.aborted) { runController.abort(entry.externalSignal?.reason) }
      }
      if (entry.externalSignal) {
        entry.externalSignal.addEventListener('abort', forwardAbort, { once: true })
      }
      const timer = setTimeout(() => {
        if (!runController.signal.aborted) { runController.abort(new AgentTimeoutError(entry.timeoutMs)) }
      }, entry.timeoutMs)

      void entry
        .run(runController.signal, { queueWaitMs, priority: entry.priority })
        .finally(() => {
          clearTimeout(timer)
          if (entry.externalSignal) {
            entry.externalSignal.removeEventListener('abort', forwardAbort)
          }
          this.activeControllers.delete(runController)
          this.active--
          this.drain()
        })
    }
  }
}

export const agentLimiter = new AgentLimiter()

export function configureLimiter(maxConcurrency: number): void {
  agentLimiter.configure(maxConcurrency)
}
