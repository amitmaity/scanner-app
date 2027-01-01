import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings'
import { makePage, makeText } from '../test/fixtures'

vi.mock('../lib/export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/export')>()
  return {
    ...actual,
    buildPdf: vi.fn(),
    buildImages: vi.fn(),
    downloadFiles: vi.fn(),
    shareFiles: vi.fn(),
    canShareFormat: vi.fn(() => false),
  }
})

import { buildImages, buildPdf, canShareFormat, downloadFiles, shareFiles } from '../lib/export'
import { ExportDialog } from './ExportDialog'

const page = makePage('p1')
const readPage = makePage('p1', { text: makeText('Hello') })
const pdfFile = { blob: new Blob(['%PDF']), name: 'scan.pdf' }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const onRecognize = vi.fn()

function setup(documentName = 'Scan 25/11/2026, 13:42', settings: Partial<Settings> = {}) {
  const onClose = vi.fn()
  render(
    <ExportDialog
      pages={[page]}
      documentName={documentName}
      settings={{ ...DEFAULT_SETTINGS, ...settings }}
      onSettingsChange={vi.fn()}
      onRecognize={onRecognize}
      onClose={onClose}
    />,
  )
  return onClose
}

describe('ExportDialog', () => {
  beforeEach(() => {
    vi.mocked(buildPdf).mockReset().mockResolvedValue(pdfFile)
    vi.mocked(buildImages).mockReset()
    onRecognize.mockReset().mockResolvedValue([readPage])
    vi.mocked(downloadFiles).mockReset().mockResolvedValue()
    vi.mocked(shareFiles).mockReset().mockResolvedValue()
    vi.mocked(canShareFormat).mockReset().mockReturnValue(false)
  })

  it('suggests a filename that keeps the date readable', () => {
    setup()
    expect(screen.getByLabelText('Filename')).toHaveValue('Scan 25-11-2026, 13-42')
  })

  it('downloads the PDF and closes', async () => {
    const onClose = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Download' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    // The text is read first, so the PDF can be searched.
    expect(buildPdf).toHaveBeenCalledWith(
      [readPage],
      'Scan 25-11-2026, 13-42',
      { pageSize: 'a4', quality: 'best', searchable: true },
      expect.any(Function),
    )
    expect(downloadFiles).toHaveBeenCalledWith([pdfFile])
  })

  it('closes on Escape or a backdrop tap, but not while exporting', async () => {
    const pending = deferred<typeof pdfFile>()
    vi.mocked(buildPdf).mockReturnValue(pending.promise)
    const onClose = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('presentation'))
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => pending.resolve(pdfFile))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('still exports when the text cannot be read, and says so', async () => {
    onRecognize.mockRejectedValue(new Error('offline'))
    const onClose = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Download' }))

    expect(await screen.findByText(/isn’t searchable/)).toBeInTheDocument()
    expect(downloadFiles).toHaveBeenCalledWith([pdfFile])
    expect(vi.mocked(buildPdf).mock.calls[0][2]).toMatchObject({ searchable: false })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('can be cancelled while text is being read', async () => {
    onRecognize.mockImplementation(
      (_ids, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason))
        }),
    )
    const onClose = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    // Back to the options, with nothing exported and nothing to apologise for.
    expect(await screen.findByRole('button', { name: 'Download' })).toBeEnabled()
    expect(buildPdf).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('does not read text when the PDF needn’t be searchable', async () => {
    const onClose = setup('Scan', { searchablePdf: false })

    fireEvent.click(screen.getByRole('button', { name: 'Download' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onRecognize).not.toHaveBeenCalled()
  })

  it('exports the text alone', async () => {
    const onClose = setup('Notes')

    fireEvent.click(screen.getByLabelText('Text only'))
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(vi.mocked(downloadFiles).mock.calls[0][0]).toEqual([
      expect.objectContaining({ name: 'Notes.txt' }),
    ])
  })

  it('closes on Escape when idle', () => {
    const onClose = setup()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('shares through the system sheet where supported', async () => {
    vi.mocked(canShareFormat).mockReturnValue(true)
    const onClose = setup('Receipts')

    fireEvent.click(screen.getByRole('button', { name: 'Share' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(shareFiles).toHaveBeenCalledWith([pdfFile], 'Receipts')
    expect(downloadFiles).not.toHaveBeenCalled()
  })

  it('stays open when the share sheet is dismissed', async () => {
    vi.mocked(canShareFormat).mockReturnValue(true)
    vi.mocked(shareFiles).mockRejectedValue(new DOMException('cancelled', 'AbortError'))
    const onClose = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Share' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Share' })).toBeEnabled())
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks for another tap when preparing outlasted the share permission', async () => {
    vi.mocked(canShareFormat).mockReturnValue(true)
    vi.mocked(shareFiles)
      .mockRejectedValueOnce(new DOMException('no activation', 'NotAllowedError'))
      .mockResolvedValueOnce()
    const onClose = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Share now' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(shareFiles).toHaveBeenCalledTimes(2)
    // The files built the first time are reused.
    expect(buildPdf).toHaveBeenCalledTimes(1)
  })

  it('delivers the images that worked and names the ones that failed', async () => {
    const good = { blob: new Blob(['1']), name: 'scan-1.jpg' }
    vi.mocked(buildImages).mockResolvedValue({ files: [good], failedPages: [2] })
    const onClose = setup()

    fireEvent.click(screen.getByLabelText('JPEG images'))
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to export page 2.')
    expect(downloadFiles).toHaveBeenCalledWith([good])
    expect(onClose).not.toHaveBeenCalled()
  })
})
