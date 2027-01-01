export type Lock = <T>(task: () => Promise<T>) => Promise<T>

/** Runs tasks one at a time, in the order they were requested. Starts at once when idle. */
export function createLock(): Lock {
  const waiting: (() => void)[] = []
  let locked = false
  return async (task) => {
    if (locked) await new Promise<void>((resolve) => waiting.push(resolve))
    locked = true
    try {
      return await task()
    } finally {
      // Hand over directly, so nothing new can slip in ahead of the queue.
      const next = waiting.shift()
      if (next) next()
      else locked = false
    }
  }
}
