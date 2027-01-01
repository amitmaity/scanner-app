import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makePage } from '../test/fixtures'
import { PageViewer } from './PageViewer'

type Props = Parameters<typeof PageViewer>[0]

function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    pages: [makePage('p1'), makePage('p2'), makePage('p3', { mode: 'businesscard' })],
    pageId: 'p2',
    isBusy: false,
    onBack: vi.fn(),
    onOpenPage: vi.fn(),
    onCrop: vi.fn(),
    onFilter: vi.fn(),
    onRotate: vi.fn(),
    onMarkup: vi.fn(),
    onShowText: vi.fn(),
    onSaveContact: vi.fn(),
    onRetake: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  }
  render(<PageViewer {...props} />)
  return props
}

function swipe(from: number, to: number) {
  const image = screen.getByAltText(/^Page \d/)
  fireEvent.touchStart(image, { touches: [{ clientX: from, clientY: 100 }] })
  fireEvent.touchEnd(image, { changedTouches: [{ clientX: to, clientY: 105 }] })
}

describe('PageViewer', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:page')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  })

  it('goes between pages by swipe and arrow key', () => {
    const { onOpenPage } = setup()
    swipe(300, 100)
    expect(onOpenPage).toHaveBeenLastCalledWith('p3')
    swipe(100, 300)
    expect(onOpenPage).toHaveBeenLastCalledWith('p1')
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(onOpenPage).toHaveBeenLastCalledWith('p3')
    expect(onOpenPage).toHaveBeenCalledTimes(3)
  })

  it('ignores short movements and changes in progress', () => {
    const idle = setup()
    swipe(300, 270)
    expect(idle.onOpenPage).not.toHaveBeenCalled()
  })

  it('does not change page while this one is being saved', () => {
    const busy = setup({ isBusy: true })
    swipe(300, 100)
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(busy.onOpenPage).not.toHaveBeenCalled()
  })

  it('offers to save a contact only for business cards', () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Contact' })).not.toBeInTheDocument()

    const card = setup({ pageId: 'p3' })
    fireEvent.click(screen.getByRole('button', { name: 'Contact' }))
    expect(card.onSaveContact).toHaveBeenCalledWith('p3')
  })
})
