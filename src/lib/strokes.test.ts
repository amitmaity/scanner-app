import { describe, expect, it } from 'vitest'
import type { Stroke } from '../types'
import { fullFrame } from './geometry'
import { groupErasures, remapStrokes, strokeBounds } from './strokes'

const stroke: Stroke = {
  tool: 'pen',
  color: '#000',
  size: 0.1,
  points: [
    { x: 0.5, y: 0.5 },
    { x: 0.6, y: 0.5 },
  ],
}

describe('strokeBounds', () => {
  it('covers the brush plus a margin, inside the page', () => {
    const box = strokeBounds(stroke, { width: 1000, height: 500 })
    // Centre line 500–600, brush radius 50, margin 14.
    expect(box).toEqual({ x: 436, y: 186, width: 228, height: 128 })
  })

  it('is clipped at the page edges', () => {
    const edge = { ...stroke, points: [{ x: 0, y: 0 }] }
    const box = strokeBounds(edge, { width: 1000, height: 500 })
    expect(box.x).toBe(0)
    expect(box.y).toBe(0)
  })
})

describe('groupErasures', () => {
  const erase = (x: number): Stroke => ({
    tool: 'erase',
    color: '',
    size: 0.05,
    points: [{ x, y: 0.5 }],
  })
  const size = { width: 1000, height: 1000 }

  it('fills touching strokes together and distant ones apart', () => {
    const [far, a, b] = [erase(0.9), erase(0.2), erase(0.26)]
    const groups = groupErasures([a, far, b], size)
    expect(groups.map((g) => g.strokes)).toEqual([[far], [a, b]])
  })

  it('joins two groups when a stroke bridges them', () => {
    const groups = groupErasures([erase(0.2), erase(0.35), erase(0.275)], size)
    expect(groups).toHaveLength(1)
    expect(groups[0].strokes).toHaveLength(3)
  })
})

describe('remapStrokes', () => {
  const photo = fullFrame(200, 100)
  const half = fullFrame(100, 100)

  it('returns the same strokes when the crop has not changed', () => {
    const strokes = [stroke]
    expect(remapStrokes(strokes, photo, fullFrame(200, 100))).toBe(strokes)
  })

  it('keeps position and printed size when the crop changes', () => {
    const [moved] = remapStrokes([stroke], photo, half)
    // Photo pixel (100, 50) is the right edge of the left half.
    expect(moved.points[0].x).toBeCloseTo(1)
    expect(moved.points[0].y).toBeCloseTo(0.5)
    // 10% of 200px is 20px, or 20% of 100px.
    expect(moved.size).toBeCloseTo(0.2)
  })
})
