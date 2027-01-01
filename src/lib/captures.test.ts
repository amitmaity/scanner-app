import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./detectEdges', () => ({ findPageCorners: vi.fn() }))

import { capturesFromImport, capturesFromPhoto } from './captures'
import { findPageCorners } from './detectEdges'
import { fullFrame } from './geometry'

const photo = {
  blob: new Blob(['photo']),
  canvas: document.createElement('canvas'),
  width: 400,
  height: 300,
}

describe('captures', () => {
  beforeEach(() => {
    vi.mocked(findPageCorners).mockReset().mockResolvedValue(null)
  })

  it('crops to the page that was found', async () => {
    const corners = fullFrame(200, 100)
    vi.mocked(findPageCorners).mockResolvedValue(corners)

    const [capture, ...others] = await capturesFromPhoto(photo, 'document')

    expect(others).toHaveLength(0)
    expect(capture).toMatchObject({ corners, mode: 'document', filter: { mode: 'auto' } })
  })

  it('keeps the whole photo when no page is found', async () => {
    const [capture] = await capturesFromPhoto(photo, 'whiteboard')
    expect(capture.corners).toEqual(fullFrame(400, 300))
    expect(capture.filter.mode).toBe('whiteboard')
  })

  it('makes two pages from a book, sharing the photo', async () => {
    const [left, right] = await capturesFromPhoto(photo, 'book')
    expect(left.blob).toBe(right.blob)
    expect(left.corners[1]).toEqual({ x: 200, y: 0 })
    expect(right.corners[0]).toEqual({ x: 200, y: 0 })
  })

  it('leaves PDF pages uncropped and unfiltered, whatever the mode', async () => {
    const captures = await capturesFromImport({ ...photo, kind: 'pdf' }, 'book')
    expect(captures).toHaveLength(1)
    expect(captures[0]).toMatchObject({ mode: 'document', filter: { mode: 'color' } })
    expect(findPageCorners).not.toHaveBeenCalled()
  })
})
