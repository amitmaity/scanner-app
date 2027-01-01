import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { makePage } from '../test/fixtures'
import { PageList } from './PageList'

type Props = Parameters<typeof PageList>[0]

function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    pages: [makePage('p1'), makePage('p2'), makePage('p3')],
    processingCount: 0,
    isImporting: false,
    isBusy: false,
    selection: null,
    onSelectionChange: vi.fn(),
    onAddPage: vi.fn(),
    onOpenPage: vi.fn(),
    onMovePage: vi.fn(),
    onDeletePages: vi.fn(),
    onRotatePages: vi.fn(),
    onFilterPages: vi.fn(),
    onShowText: vi.fn(),
    onExport: vi.fn(),
    ...overrides,
  }
  render(<PageList {...props} />)
  return props
}

describe('PageList', () => {
  it('opens a page, or selects it while selecting', () => {
    const viewing = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Open page 2' }))
    expect(viewing.onOpenPage).toHaveBeenCalledWith('p2')

    const selecting = setup({ selection: new Set(['p1']) })
    fireEvent.click(screen.getByRole('button', { name: 'Select page 2' }))
    expect(selecting.onSelectionChange).toHaveBeenCalledWith(new Set(['p1', 'p2']))
  })

  it('moves pages with the arrow keys, but not past the ends', () => {
    const { onMovePage } = setup()
    const handle = screen.getByRole('button', { name: /^Move page 1/ })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onMovePage).not.toHaveBeenCalled()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onMovePage).toHaveBeenCalledWith(0, 1)
  })

  it('moves a page to where it is dropped', () => {
    const { onMovePage } = setup()
    // jsdom has no layout, so lay the cards out in a row.
    const grid = document.querySelector('.pages-grid')!
    ;[...grid.children].forEach((card, i) => {
      card.getBoundingClientRect = () => new DOMRect(i * 100, 0, 90, 100)
    })
    const handle = screen.getByRole('button', { name: /^Move page 1/ })
    handle.setPointerCapture = vi.fn()

    fireEvent.pointerDown(handle, { pointerId: 1 })
    fireEvent(handle, new MouseEvent('pointermove', { bubbles: true, clientX: 250, clientY: 50 }))
    fireEvent.pointerUp(handle)

    expect(onMovePage).toHaveBeenCalledWith(0, 2)
  })

  it('acts on the selected pages in page order', () => {
    const props = setup({ selection: new Set(['p3', 'p1']) })

    fireEvent.click(screen.getByRole('button', { name: 'Rotate' }))
    expect(props.onRotatePages).toHaveBeenCalledWith(['p1', 'p3'])

    fireEvent.change(screen.getByLabelText('Filter for selected pages'), {
      target: { value: 'grayscale' },
    })
    expect(props.onFilterPages).toHaveBeenCalledWith(['p1', 'p3'], 'grayscale')

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(props.onDeletePages).toHaveBeenCalledWith(['p1', 'p3'])
    expect(props.onSelectionChange).toHaveBeenLastCalledWith(null)
  })

  it('holds back exporting until every photo has become a page', () => {
    setup({ processingCount: 2 })
    expect(screen.getByRole('status')).toHaveTextContent('Processing 2 pages…')
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled()
  })
})
