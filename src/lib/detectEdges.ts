import type { Point } from '../types'
import { detectQuad } from './cv/client'
import { clampPoint, defaultCorners } from './geometry'
import { blobToImage, canvasToRaw, scaleToFit, type ImageSource } from './image'

/** Detection runs on a copy this size: full-resolution photos are slow on
 * phones and add nothing to finding four page corners. */
export const DETECT_MAX_SIDE = 800

/** The page outline in full-image coordinates (top-left first, clockwise), or null. */
export async function findPageCorners(
  source: Blob | ImageSource,
  width: number,
  height: number,
): Promise<Point[] | null> {
  const image = source instanceof Blob ? await blobToImage(source) : source
  const small = scaleToFit(image, DETECT_MAX_SIDE)
  const toFull = width / small.width

  const quad = await detectQuad(canvasToRaw(small))
  return quad?.map((p) => clampPoint({ x: p.x * toFull, y: p.y * toFull }, width, height)) ?? null
}

/** Like `findPageCorners`, but with an inset frame to adjust when there's no outline. */
export async function detectDocumentEdges(
  source: Blob | ImageSource,
  width: number,
  height: number,
): Promise<Point[]> {
  return (await findPageCorners(source, width, height)) ?? defaultCorners(width, height)
}
