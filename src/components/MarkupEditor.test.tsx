import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Stroke } from '../types'

vi.mock('../lib/strokes', () => ({
  applyStrokes: vi.fn(async (canvas: HTMLCanvasElement) => canvas),
  drawStroke: vi.fn(),
}))
vi.mock('../lib/image', () => ({
  get2d: () => ({
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
  }),
}))

import { applyStrokes } from '../lib/strokes'
import { MarkupEditor } from './MarkupEditor'

const existing: Stroke = { tool: 'pen', color: '#000', size: 0.01, points: [{ x: 0.1, y: 0.1 }] }

async function setup(rotation = 0, strokes: Stroke[] = []) {
  const base = Object.assign(document.createElement('canvas'), { width: 100, height: 200 })
  const props = {
    session: { pageId: 'p1', base, strokes, rotation },
    isProcessing: false,
    onSave: vi.fn(),
    onCancel: vi.fn(),
  }
  await act(async () => void render(<MarkupEditor {...props} />))
  const canvas = screen.getByLabelText(/^Page\. Draw/)
  canvas.setPointerCapture = vi.fn()
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  return { props, canvas }
}

async function draw(canvas: HTMLElement, x: number, y: number) {
  // jsdom's PointerEvent drops isPrimary and the position, so build them on.
  const event = (type: string, clientX: number, clientY: number) =>
    Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0 }), {
      isPrimary: true,
      pointerId: 1,
    })
  await act(async () => {
    fireEvent(canvas, event('pointerdown', x, y))
    fireEvent(canvas, event('pointermove', x + 10, y))
    fireEvent(canvas, event('pointerup', x + 10, y))
  })
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))

describe('MarkupEditor', () => {
  beforeEach(() => {
    vi.mocked(applyStrokes).mockClear()
  })

  it('saves strokes in page coordinates with the chosen tool', async () => {
    const { props, canvas } = await setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Pen' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }))
    await draw(canvas, 20, 50)
    save()

    expect(props.onSave).toHaveBeenCalledWith([
      expect.objectContaining({
        tool: 'pen',
        color: '#dc2626',
        points: [
          { x: 0.2, y: 0.5 },
          { x: 0.3, y: 0.5 },
        ],
      }),
    ])
  })

  it('turns positions back when the page is shown rotated', async () => {
    const { props, canvas } = await setup(90)
    // Shown a quarter turn left, the page's top-right corner is at the top left.
    await draw(canvas, 0, 0)
    save()

    const [stroke] = props.onSave.mock.calls[0][0] as Stroke[]
    expect(stroke.points[0]).toEqual({ x: 1, y: 0 })
  })

  it('undoes and redoes, including markup from before', async () => {
    const { props, canvas } = await setup(0, [existing])
    await draw(canvas, 20, 50)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Undo' })))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()

    await act(
      async () => void fireEvent.keyDown(document, { key: 'z', ctrlKey: true, shiftKey: true }),
    )
    save()
    expect(props.onSave).toHaveBeenCalledWith([existing])
  })

  it('asks before discarding changes, but not when there are none', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { props, canvas } = await setup()
    await draw(canvas, 20, 50)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(ask).toHaveBeenCalled()
    expect(props.onCancel).not.toHaveBeenCalled()

    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Undo' })))
    ask.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(ask).not.toHaveBeenCalled()
    expect(props.onCancel).toHaveBeenCalled()
  })
})
