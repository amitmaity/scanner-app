import type { Point } from '../types'

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/**
 * Orders four points clockwise (on screen, y pointing down) starting from the
 * top-left. Sorting by angle around the centroid works at any rotation and
 * untangles a quad whose corners were dragged past each other, where sorting by
 * y can pair diagonal corners and produce a twisted warp.
 */
export function orderPoints(points: Point[]): Point[] {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length
  const angle = (p: Point) => Math.atan2(p.y - cy, p.x - cx)
  const sorted = [...points].sort((a, b) => angle(a) - angle(b))

  let start = 0
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].x + sorted[i].y < sorted[start].x + sorted[start].y) start = i
  }
  return [...sorted.slice(start), ...sorted.slice(0, start)]
}

export function isConvexQuad(points: Point[]): boolean {
  if (points.length !== 4) return false
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const p1 = points[i]
    const p2 = points[(i + 1) % 4]
    const p3 = points[(i + 2) % 4]
    const cross = (p2.x - p1.x) * (p3.y - p2.y) - (p2.y - p1.y) * (p3.x - p2.x)
    if (cross === 0) continue
    const currentSign = cross > 0 ? 1 : -1
    if (sign === 0) sign = currentSign
    else if (sign !== currentSign) return false
  }
  return true
}

/** Page corners seen in perspective stay well away from these angles. */
const MIN_PAGE_ANGLE = 40
const MAX_PAGE_ANGLE = 140

/** Whether a quad could be a flat rectangular page photographed at an angle. */
export function isPageShaped(points: Point[]): boolean {
  if (!isConvexQuad(points)) return false
  return points.every((p, i) => {
    const a = points[(i + 3) % 4]
    const b = points[(i + 1) % 4]
    const cos =
      ((a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y)) / (distance(a, p) * distance(b, p))
    const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
    return angle >= MIN_PAGE_ANGLE && angle <= MAX_PAGE_ANGLE
  })
}

/** Output size for a perspective crop: the longer of each pair of opposite edges. */
export function computeOutputSize(corners: Point[]): { width: number; height: number } {
  const [tl, tr, br, bl] = orderPoints(corners)
  const width = Math.max(distance(tl, tr), distance(bl, br))
  const height = Math.max(distance(tl, bl), distance(tr, br))
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  }
}

/** A frame inset 5% from the image edges, ordered top-left clockwise. */
export function defaultCorners(width: number, height: number): Point[] {
  const margin = Math.min(width, height) * 0.05
  return [
    { x: margin, y: margin },
    { x: width - margin, y: margin },
    { x: width - margin, y: height - margin },
    { x: margin, y: height - margin },
  ]
}

export function clampPoint(p: Point, width: number, height: number): Point {
  return {
    x: Math.max(0, Math.min(width, p.x)),
    y: Math.max(0, Math.min(height, p.y)),
  }
}

/** The whole image, ordered top-left clockwise. */
export function fullFrame(width: number, height: number): Point[] {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** Splits an open book's outline down the middle into its left and right pages. */
export function splitSpread(corners: Point[]): [Point[], Point[]] {
  const [tl, tr, br, bl] = orderPoints(corners)
  const top = midpoint(tl, tr)
  const bottom = midpoint(bl, br)
  return [
    [tl, top, bottom, bl],
    [top, tr, br, bottom],
  ]
}

/** Row-major 3×3 projective transform. */
type Homography = readonly number[]

/** The transform taking the unit square to `quad` (top-left first, clockwise). */
function unitSquareTo(quad: Point[]): Homography {
  const [p0, p1, p2, p3] = quad
  const dx1 = p1.x - p2.x
  const dx2 = p3.x - p2.x
  const dy1 = p1.y - p2.y
  const dy2 = p3.y - p2.y
  const sx = p0.x - p1.x + p2.x - p3.x
  const sy = p0.y - p1.y + p2.y - p3.y
  const det = dx1 * dy2 - dx2 * dy1
  const g = det === 0 ? 0 : (sx * dy2 - dx2 * sy) / det
  const h = det === 0 ? 0 : (dx1 * sy - sx * dy1) / det
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
    1,
  ]
}

/** Inverse up to scale, which is all a projective transform needs. */
function invert(m: Homography): Homography {
  const [a, b, c, d, e, f, g, h, i] = m
  return [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ]
}

function project(m: Homography, p: Point): Point {
  const w = m[6] * p.x + m[7] * p.y + m[8]
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / w,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / w,
  }
}

/**
 * Converts positions on a page cropped at `from` (as fractions of the page) to
 * the same spots on the page cropped at `to`, so markup stays on the content it
 * was drawn over when the borders are adjusted.
 */
export function remapBetweenCrops(from: Point[], to: Point[]): (p: Point) => Point {
  const toPhoto = unitSquareTo(orderPoints(from))
  const toPage = invert(unitSquareTo(orderPoints(to)))
  return (p) => project(toPage, project(toPhoto, p))
}

/** Quarter turns (counter-clockwise, as pages store them) as 0–3. */
export function quarterTurns(degrees: number): number {
  return ((Math.round(degrees / 90) % 4) + 4) % 4
}

/** Where a point on the upright page (as fractions) lands once it is rotated. */
export function rotateUnitPoint({ x, y }: Point, degrees: number): Point {
  switch (quarterTurns(degrees)) {
    case 1:
      return { x: y, y: 1 - x }
    case 2:
      return { x: 1 - x, y: 1 - y }
    case 3:
      return { x: 1 - y, y: x }
    default:
      return { x, y }
  }
}
