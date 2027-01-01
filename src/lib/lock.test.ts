import { describe, expect, it } from 'vitest'
import { createLock } from './lock'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createLock', () => {
  it('starts at once when idle', () => {
    let started = false
    void createLock()(async () => {
      started = true
    })
    expect(started).toBe(true)
  })

  it('runs tasks one at a time, in order, even after a failure', async () => {
    const lock = createLock()
    const log: string[] = []
    const task = (name: string, fails = false) =>
      lock(async () => {
        log.push(`${name} start`)
        await tick()
        log.push(`${name} end`)
        if (fails) throw new Error(name)
      })

    const results = await Promise.allSettled([task('a'), task('b', true), task('c')])

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
    expect(log).toEqual(['a start', 'a end', 'b start', 'b end', 'c start', 'c end'])
  })
})
