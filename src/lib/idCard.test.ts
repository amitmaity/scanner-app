import { describe, expect, it } from 'vitest'
import { cardPositions } from './idCard'

describe('cardPositions', () => {
  it('centres one card on the sheet', () => {
    const [only] = cardPositions(1)
    expect(only.x).toBe(735)
    // A4 at 300 dpi is 3508 px tall; the card is 638.
    expect(only.y).toBe(1435)
  })

  it('stacks front above back without overlap', () => {
    const [front, back] = cardPositions(2)
    expect(back.x).toBe(front.x)
    expect(back.y - front.y).toBeGreaterThan(638)
  })
})
