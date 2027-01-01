/** Turns a photo or imported page into the saved pages it should become. */
import { defaultFilterFor, type CaptureInput, type ScanMode } from '../types'
import { findPageCorners } from './detectEdges'
import { fullFrame, splitSpread } from './geometry'
import type { NormalizedImage } from './image'
import type { ImportedImage } from './importFiles'

/** One page per photo, or two for a book. Without a visible outline the whole photo is kept. */
export async function capturesFromPhoto(
  image: NormalizedImage,
  mode: ScanMode,
): Promise<CaptureInput[]> {
  const corners =
    (await findPageCorners(image.canvas, image.width, image.height)) ??
    fullFrame(image.width, image.height)
  const outlines = mode === 'book' ? splitSpread(corners) : [corners]
  return outlines.map((outline) => ({
    blob: image.blob,
    corners: outline,
    mode,
    filter: defaultFilterFor(mode),
  }))
}

export async function capturesFromImport(
  image: ImportedImage,
  mode: ScanMode,
): Promise<CaptureInput[]> {
  if (image.kind === 'photo') return capturesFromPhoto(image, mode)
  return [
    {
      blob: image.blob,
      corners: fullFrame(image.width, image.height),
      mode: 'document',
      filter: { ...defaultFilterFor('document'), mode: 'color' },
    },
  ]
}
