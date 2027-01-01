import { describe, expect, it } from 'vitest'
import type { Point } from '../types'
import { createAutoCapture, STEADY_FRAMES, type AutoCapture } from './autoCapture'

const FRAME = { width: 300, height: 400 }

function page(offset = 0): Point[] {
  return [
    { x: 50 + offset, y: 50 },
    { x: 250 + offset, y: 50 },
    { x: 250 + offset, y: 350 },
    { x: 50 + offset, y: 350 },
  ]
}

/** Feeds the same outline until it triggers; returns how many checks that took. */
function checksUntilCapture(auto: AutoCapture, corners: Point[], limit = 30): number | null {
  for (let i = 1; i <= limit; i++) if (auto.update(corners, FRAME)) return i
  return null
}

describe('auto-capture', () => {
  it('fires once the page has been still long enough', () => {
    // The first check has nothing to compare with.
    expect(checksUntilCapture(createAutoCapture(), page())).toBe(STEADY_FRAMES + 1)
  })

  it('starts over when the page moves', () => {
    const auto = createAutoCapture()
    for (let i = 0; i < STEADY_FRAMES; i++) auto.update(page(), FRAME)
    expect(auto.progress()).toBeGreaterThan(0.5)

    expect(auto.update(page(30), FRAME)).toBe(false)
    expect(auto.progress()).toBe(0)
  })

  it('does not photograph the same page twice', () => {
    const auto = createAutoCapture()
    checksUntilCapture(auto, page())
    auto.captured()

    expect(checksUntilCapture(auto, page())).toBeNull()
  })

  it('is ready again once the page is taken away', () => {
    const auto = createAutoCapture()
    checksUntilCapture(auto, page())
    auto.captured()

    for (let i = 0; i < 3; i++) auto.update(null, FRAME)

    expect(checksUntilCapture(auto, page())).not.toBeNull()
  })

  it('is ready again when a page shows up somewhere else', () => {
    const auto = createAutoCapture()
    checksUntilCapture(auto, page())
    auto.captured()

    expect(checksUntilCapture(auto, page(80))).not.toBeNull()
  })
})
