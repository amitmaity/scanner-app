import { describe, expect, it } from 'vitest'
import {
  clampPoint,
  computeOutputSize,
  defaultCorners,
  fullFrame,
  isConvexQuad,
  isPageShaped,
  orderPoints,
  remapBetweenCrops,
  rotateUnitPoint,
  splitSpread,
} from './geometry'

const square = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
]

function rotate(points: { x: number; y: number }[], degrees: number) {
  const r = (degrees * Math.PI) / 180
  return points.map(({ x, y }) => ({
    x: Math.round((x * Math.cos(r) - y * Math.sin(r)) * 1000) / 1000,
    y: Math.round((x * Math.sin(r) + y * Math.cos(r)) * 1000) / 1000,
  }))
}

describe('orderPoints', () => {
  it('orders shuffled corners top-left, clockwise', () => {
    const shuffled = [square[2], square[0], square[3], square[1]]
    expect(orderPoints(shuffled)).toEqual(square)
  })

  it('keeps a consistent clockwise cycle at any rotation', () => {
    for (const degrees of [15, 30, 44, 46, 60, 89]) {
      const rotated = rotate(square, degrees)
      const ordered = orderPoints([rotated[3], rotated[1], rotated[0], rotated[2]])
      // Whatever corner comes first, each next one must be the clockwise
      // neighbour, so the warp is never mirrored or twisted.
      const start = rotated.findIndex((p) => p.x === ordered[0].x && p.y === ordered[0].y)
      expect(ordered).toEqual([0, 1, 2, 3].map((i) => rotated[(start + i) % 4]))
      expect(isConvexQuad(ordered)).toBe(true)
    }
  })

  it('untangles corners that were dragged past each other', () => {
    // Top corners swapped: drawn in this order the quad crosses itself.
    const twisted = [square[1], square[0], square[2], square[3]]
    expect(isConvexQuad(twisted)).toBe(false)
    expect(orderPoints(twisted)).toEqual(square)
  })
})

describe('computeOutputSize', () => {
  it('uses the longer of each pair of opposite edges', () => {
    const trapezoid = [
      { x: 10, y: 0 },
      { x: 90, y: 0 },
      { x: 100, y: 50 },
      { x: 0, y: 50 },
    ]
    expect(computeOutputSize(trapezoid)).toEqual({ width: 100, height: 51 })
  })

  it('never returns a zero size', () => {
    const point = { x: 5, y: 5 }
    expect(computeOutputSize([point, point, point, point])).toEqual({ width: 1, height: 1 })
  })
})

describe('defaultCorners', () => {
  it('insets 5% of the short side, top-left clockwise', () => {
    expect(defaultCorners(200, 100)).toEqual([
      { x: 5, y: 5 },
      { x: 195, y: 5 },
      { x: 195, y: 95 },
      { x: 5, y: 95 },
    ])
  })
})

describe('clampPoint', () => {
  it('keeps points inside the image', () => {
    expect(clampPoint({ x: -3, y: 120 }, 100, 100)).toEqual({ x: 0, y: 100 })
  })
})

describe('isPageShaped', () => {
  it('accepts a page seen in perspective and rejects slivers', () => {
    expect(isPageShaped(square)).toBe(true)
    const tilted = [
      { x: 20, y: 0 },
      { x: 80, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ]
    expect(isPageShaped(tilted)).toBe(true)
    const sliver = [
      { x: 0, y: 0 },
      { x: 90, y: 30 },
      { x: 100, y: 40 },
      { x: 10, y: 10 },
    ]
    expect(isPageShaped(sliver)).toBe(false)
  })
})

describe('splitSpread', () => {
  it('cuts a book down the middle, left page first', () => {
    const [left, right] = splitSpread(fullFrame(200, 100))
    expect(left).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ])
    expect(right[0]).toEqual({ x: 100, y: 0 })
    expect(right[2]).toEqual({ x: 200, y: 100 })
  })
})

describe('remapBetweenCrops', () => {
  it('keeps a mark on the same spot when the crop is tightened', () => {
    const inner = [
      { x: 50, y: 20 },
      { x: 150, y: 20 },
      { x: 150, y: 80 },
      { x: 50, y: 80 },
    ]
    const map = remapBetweenCrops(fullFrame(200, 100), inner)
    // (0.5, 0.5) is photo pixel (100, 50), the centre of the inner crop too.
    expect(map({ x: 0.5, y: 0.5 }).x).toBeCloseTo(0.5)
    // Photo pixel (50, 20) becomes the new top-left corner.
    const corner = map({ x: 0.25, y: 0.2 })
    expect(corner.x).toBeCloseTo(0)
    expect(corner.y).toBeCloseTo(0)
  })

  it('undoes itself for perspective crops', () => {
    const skewed = [
      { x: 30, y: 10 },
      { x: 170, y: 25 },
      { x: 190, y: 95 },
      { x: 5, y: 80 },
    ]
    const there = remapBetweenCrops(fullFrame(200, 100), skewed)
    const back = remapBetweenCrops(skewed, fullFrame(200, 100))
    const p = back(there({ x: 0.3, y: 0.7 }))
    expect(p.x).toBeCloseTo(0.3)
    expect(p.y).toBeCloseTo(0.7)
  })
})

describe('rotateUnitPoint', () => {
  it('turns counter-clockwise, as saved rotations do', () => {
    // The top-right corner moves to the top-left.
    expect(rotateUnitPoint({ x: 1, y: 0 }, 90)).toEqual({ x: 0, y: 0 })
  })

  it('is undone by the opposite turn at every angle', () => {
    for (const degrees of [0, 90, 180, 270]) {
      const p = rotateUnitPoint(rotateUnitPoint({ x: 0.2, y: 0.9 }, degrees), -degrees)
      expect(p.x).toBeCloseTo(0.2)
      expect(p.y).toBeCloseTo(0.9)
    }
  })
})
