export interface Outcome<T> {
  done: (value: T) => void
  /** Required, so that ignoring a failure is a choice and not an oversight. */
  failed: (error: unknown) => void
}

/**
 * Drops the result of async work, success or failure, once what it was for is no longer on screen.
 * Use `start` for work that replaces what is shown, `follow` for an action on what is shown now, and
 * `cancel` when nothing is shown.
 */
export function createLatest() {
  let current = 0

  async function settle<T>(mine: number, work: Promise<T>, { done, failed }: Outcome<T>): Promise<void> {
    try {
      const value = await work
      if (mine === current) { done(value) }
    } catch (error) {
      if (mine === current) { failed(error) }
    }
  }

  return {
    start: <T>(work: Promise<T>, outcome: Outcome<T>) => settle(++current, work, outcome),
    follow: <T>(work: Promise<T>, outcome: Outcome<T>) => settle(current, work, outcome),
    cancel: () => { current++ },
  }
}
