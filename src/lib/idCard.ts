/** Lays out both sides of an ID card at real size on one A4 page, ready to print. */
import type { Point } from '../types'
import { CAPTURE_JPEG_QUALITY, canvasToBlob, createCanvas, get2d } from './image'
import { perspectiveCorrect, rotateCanvas } from './perspective'

const DPI = 300
const mm = (value: number) => Math.round((value / 25.4) * DPI)

/** A4, and the ISO ID-1 format bank cards and most licences use. */
const SHEET = { width: mm(210), height: mm(297) }
const CARD = { width: mm(85.6), height: mm(53.98) }
const GAP = mm(20)

export interface CardSide {
  blob: Blob
  corners: Point[]
}

/** Where each side goes: centred, stacked, with the pair centred on the sheet. */
export function cardPositions(count: number): Point[] {
  const x = Math.round((SHEET.width - CARD.width) / 2)
  const total = count * CARD.height + (count - 1) * GAP
  const top = Math.round((SHEET.height - total) / 2)
  return Array.from({ length: count }, (_, i) => ({ x, y: top + i * (CARD.height + GAP) }))
}

export async function composeIdCard(
  sides: CardSide[],
): Promise<{ blob: Blob; width: number; height: number }> {
  const sheet = createCanvas(SHEET.width, SHEET.height)
  const ctx = get2d(sheet)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, sheet.width, sheet.height)
  ctx.imageSmoothingQuality = 'high'

  const positions = cardPositions(sides.length)
  for (const [i, side] of sides.entries()) {
    const card = await perspectiveCorrect(side.blob, side.corners)
    // Cards are landscape; one photographed upright is turned to match.
    const upright = card.height > card.width ? rotateCanvas(card, 90) : card
    ctx.drawImage(upright, positions[i].x, positions[i].y, CARD.width, CARD.height)
  }
  const blob = await canvasToBlob(sheet, 'image/jpeg', CAPTURE_JPEG_QUALITY)
  return { blob, width: sheet.width, height: sheet.height }
}
