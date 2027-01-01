import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ScannerError } from '../lib/errors'
import { makePage, makeText } from '../test/fixtures'
import type { Page } from '../types'
import { TextDialog } from './TextDialog'

function setup(pages: Page[], onRecognize = vi.fn()) {
  const props = {
    pages,
    documentName: 'Scan',
    language: 'eng' as const,
    onLanguageChange: vi.fn(),
    onRecognize,
    onClose: vi.fn(),
  }
  render(<TextDialog {...props} />)
  return props
}
const read = (text: string) => [makePage('p1', { text: makeText(text) })]

describe('TextDialog', () => {
  it('shows known text at once, without reading again', () => {
    const { onRecognize } = setup(read('Hello there'))
    expect(screen.getByLabelText('Recognised text')).toHaveValue('Hello there')
    expect(onRecognize).not.toHaveBeenCalled()
  })

  it('reads the page first when needed, and says when it is blank', async () => {
    setup([makePage('p1')], vi.fn().mockResolvedValue(read('')))
    expect(screen.getByText('Reading text…')).toBeInTheDocument()
    expect(await screen.findByText('No text found.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeDisabled()
  })

  it('offers another try when reading fails', async () => {
    const onRecognize = vi
      .fn()
      .mockRejectedValueOnce(new ScannerError('OCR_FAILED'))
      .mockResolvedValueOnce(read('Second time lucky'))
    setup([makePage('p1')], onRecognize)

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(await screen.findByLabelText('Recognised text')).toHaveValue('Second time lucky')
  })

  it('ignores the old language’s result once another is chosen', async () => {
    let finishEnglish!: (pages: Page[]) => void
    const onRecognize = vi
      .fn()
      .mockReturnValueOnce(new Promise<Page[]>((resolve) => (finishEnglish = resolve)))
      .mockResolvedValueOnce(read('Bonjour'))
    const props = setup([makePage('p1')], onRecognize)

    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fra' } })
    await waitFor(() => expect(screen.getByLabelText('Recognised text')).toHaveValue('Bonjour'))
    await act(async () => finishEnglish(read('Bon jour?')))

    expect(screen.getByLabelText('Recognised text')).toHaveValue('Bonjour')
    expect(props.onLanguageChange).toHaveBeenCalledWith('fra')
    expect(onRecognize).toHaveBeenLastCalledWith(
      ['p1'],
      expect.objectContaining({ language: 'fra', force: true }),
    )
  })
})
