/** Draws cleanup and markup strokes, and keeps them in place when a page is re-cropped. */
import type { Point, Stroke } from '../types'
import { inpaintImage } from './cv/client'
import { computeOutputSize, remapBetweenCrops } from './geometry'
import { canvasToRaw, createCanvas, get2d, rawToCanvas, scaleToFit } from './image'

/** Largest side of the area sent for filling. The fill is smooth, so more
 * detail would only make big brush strokes slow. */
const FILL_MAX_SIDE = 700
export const HIGHLIGHTER_OPACITY = 0.4

interface Size {
  width: number
  height: number
}

function strokeWidth(stroke: Stroke, { width, height }: Size): number {
  return Math.max(1, stroke.size * Math.max(width, height))
}

function tracePath(ctx: CanvasRenderingContext2D, points: Point[], { width, height }: Size): void {
  ctx.beginPath()
  ctx.moveTo(points[0].x * width, points[0].y * height)
  // A tap has one point; a zero-length line with round caps draws it as a dot.
  if (points.length === 1) ctx.lineTo(points[0].x * width, points[0].y * height)
  for (const p of points.slice(1)) ctx.lineTo(p.x * width, p.y * height)
  ctx.stroke()
}

/** Draws a stroke over a page of `size`. Erase strokes show as the brushed area. */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, size: Size): void {
  if (stroke.points.length === 0) return
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = strokeWidth(stroke, size)
  ctx.strokeStyle = stroke.color
  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = HIGHLIGHTER_OPACITY
    // Darkens like real ink, so text under it stays readable.
    ctx.globalCompositeOperation = 'multiply'
  }
  tracePath(ctx, stroke.points, size)
  ctx.restore()
}

interface Area extends Size {
  x: number
  y: number
}

/** The pixels a stroke touches plus a margin to sample colours from. */
export function strokeBounds(stroke: Stroke, size: Size): Area {
  const pad = strokeWidth(stroke, size) / 2 + Math.max(size.width, size.height) * 0.01 + 4
  const xs = stroke.points.map((p) => p.x * size.width)
  const ys = stroke.points.map((p) => p.y * size.height)
  const left = Math.max(0, Math.floor(Math.min(...xs) - pad))
  const top = Math.max(0, Math.floor(Math.min(...ys) - pad))
  const right = Math.min(size.width, Math.ceil(Math.max(...xs) + pad))
  const bottom = Math.min(size.height, Math.ceil(Math.max(...ys) + pad))
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

function overlaps(a: Area, b: Area): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function union(a: Area, b: Area): Area {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

interface ErasePatch {
  area: Area
  strokes: Stroke[]
}

/**
 * Groups erase strokes that are next to each other. A stain is usually brushed
 * away in several strokes; filling them one by one would smear in the part the
 * next stroke was about to cover, so each group is filled as one area.
 */
export function groupErasures(strokes: Stroke[], size: Size): ErasePatch[] {
  let patches: ErasePatch[] = []
  for (const stroke of strokes) {
    let merged: ErasePatch = { area: strokeBounds(stroke, size), strokes: [stroke] }
    const separate: ErasePatch[] = []
    for (const patch of patches) {
      if (overlaps(patch.area, merged.area)) {
        merged = {
          area: union(patch.area, merged.area),
          strokes: [...patch.strokes, ...merged.strokes],
        }
      } else {
        separate.push(patch)
      }
    }
    patches = [...separate, merged]
  }
  return patches.filter(({ area }) => area.width > 0 && area.height > 0)
}

/** Replaces the brushed pixels of `canvas` with a fill made from their surroundings. */
async function fillPatch(canvas: HTMLCanvasElement, { area, strokes }: ErasePatch): Promise<void> {
  const mask = createCanvas(area.width, area.height)
  const maskCtx = get2d(mask)
  maskCtx.translate(-area.x, -area.y)
  for (const stroke of strokes) drawStroke(maskCtx, { ...stroke, color: '#fff' }, canvas)

  const patch = createCanvas(area.width, area.height)
  const patchCtx = get2d(patch)
  patchCtx.drawImage(canvas, -area.x, -area.y)
  const filled = rawToCanvas(
    await inpaintImage(
      canvasToRaw(scaleToFit(patch, FILL_MAX_SIDE)),
      canvasToRaw(scaleToFit(mask, FILL_MAX_SIDE)),
    ),
  )

  // Keep only the brushed pixels, so everything around them stays untouched.
  patchCtx.globalCompositeOperation = 'copy'
  patchCtx.drawImage(filled, 0, 0, area.width, area.height)
  patchCtx.globalCompositeOperation = 'destination-in'
  patchCtx.drawImage(mask, 0, 0)
  get2d(canvas).drawImage(patch, area.x, area.y)
}

/** A copy of `source` with every stroke applied in order, or `source` itself if there are none. */
export async function applyStrokes(
  source: HTMLCanvasElement,
  strokes: Stroke[],
): Promise<HTMLCanvasElement> {
  if (strokes.length === 0) return source
  const canvas = scaleToFit(source)
  for (let i = 0; i < strokes.length;) {
    let end = i
    while (end < strokes.length && strokes[end].tool === 'erase') end++
    if (end > i) {
      for (const patch of groupErasures(strokes.slice(i, end), canvas)) {
        await fillPatch(canvas, patch)
      }
      i = end
    } else {
      drawStroke(get2d(canvas), strokes[i], canvas)
      i++
    }
  }
  return canvas
}

/** Moves strokes with the content under them when the crop changes. */
export function remapStrokes(strokes: Stroke[], from: Point[], to: Point[]): Stroke[] {
  if (strokes.length === 0 || from.length !== 4 || to.length !== 4) return strokes
  if (from.every((p, i) => p.x === to[i].x && p.y === to[i].y)) return strokes

  const map = remapBetweenCrops(from, to)
  const longSide = (corners: Point[]) => {
    const { width, height } = computeOutputSize(corners)
    return Math.max(width, height)
  }
  const scale = longSide(from) / longSide(to)
  return strokes.map((s) => ({ ...s, size: s.size * scale, points: s.points.map(map) }))
}
