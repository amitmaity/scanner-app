import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { makeDoc, makePage, makeText } from '../test/fixtures'
import { Library } from './Library'

const lease = {
  ...makeDoc([makePage('a', { text: makeText('Monthly rent') })], 'lease'),
  name: 'Lease',
  updatedAt: 3,
}
const taxes = { ...makeDoc([makePage('b'), makePage('c')], 'taxes'), name: 'Taxes', updatedAt: 2 }

function setup(documents = [lease, taxes]) {
  const props: Parameters<typeof Library>[0] = {
    documents,
    sortOrder: 'recent',
    processingCount: 0,
    maxNameLength: 100,
    onSortChange: vi.fn(),
    onNewScan: vi.fn(),
    onImport: vi.fn(),
    onOpen: vi.fn(),
    onRename: vi.fn(),
    onExport: vi.fn(),
    onDuplicate: vi.fn(),
    onCombine: vi.fn(),
    onDelete: vi.fn(),
  }
  const view = render(<Library {...props} />)
  return { props, ...view }
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('Library', () => {
  it('explains what to do when there are no scans', () => {
    setup([])
    expect(screen.getByText('No scans yet')).toBeInTheDocument()
    expect(screen.queryByLabelText('Search scans')).not.toBeInTheDocument()
  })

  it('finds a scan by the text on its pages and shows where', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Search scans'), { target: { value: 'rent' } })

    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText('Page 1: Monthly rent')).toBeInTheDocument()
  })

  it('combines scans in the order they were picked', () => {
    const { props } = setup()
    click('Select')
    expect(screen.getByRole('button', { name: 'Combine' })).toBeDisabled()

    click(/^Taxes/)
    click(/^Lease/)
    click('Combine')

    expect(props.onCombine).toHaveBeenCalledWith([taxes, lease])
    expect(props.onOpen).not.toHaveBeenCalled()
  })

  it('renames from the options menu', () => {
    const { props } = setup()
    click('Options for Lease')
    click('Rename')
    const dialog = within(screen.getByRole('dialog', { name: 'Rename scan' }))
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Lease 2027' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Rename' }))

    expect(props.onRename).toHaveBeenCalledWith('lease', 'Lease 2027')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('passes on every imported file', () => {
    const { props, container } = setup([])
    const files = [new File(['1'], 'a.pdf'), new File(['2'], 'b.jpg')]
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files } })
    expect(props.onImport).toHaveBeenCalledWith(files)
  })
})
