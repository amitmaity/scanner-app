import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makePage as basePage, makeText } from '../test/fixtures'
import type { Page } from '../types'

const pdfInstance = {
  addPage: vi.fn(),
  addImage: vi.fn(),
  setFont: vi.fn(),
  setFontSize: vi.fn(),
  getTextWidth: vi.fn(() => 50),
  text: vi.fn(),
  output: vi.fn(() => new Blob(['%PDF'], { type: 'application/pdf' })),
}
const jsPDFConstructor = vi.fn(() => pdfInstance)

vi.mock('jspdf', () => ({
  jsPDF: function (...args: unknown[]) {
    return jsPDFConstructor(...(args as []))
  },
}))

vi.mock('./image', () => ({
  OUTPUT_JPEG_QUALITY: 0.92,
  blobToImage: vi.fn(),
  canvasToBlob: vi.fn(),
  scaleToFit: vi.fn(() => document.createElement('canvas')),
  sourceSize: (img: { naturalWidth: number; naturalHeight: number }) => ({
    width: img.naturalWidth,
    height: img.naturalHeight,
  }),
}))

import { blobToImage, canvasToBlob } from './image'
import {
  buildImages,
  buildPdf,
  canShareFormat,
  downloadBlob,
  downloadFiles,
  joinPageText,
  paperFor,
  sanitizeFilename,
  toPdfText,
} from './export'

function jpeg(content = 'jpeg-bytes'): Blob {
  return new Blob([content], { type: 'image/jpeg' })
}

function makePage(id: string, processed: Blob | null = jpeg()): Page {
  return basePage(id, { originalBlob: jpeg('original'), processedBlob: processed })
}

const OPTIONS = { pageSize: 'a4', quality: 'best', searchable: false } as const

function makeImg(width = 100, height = 200): HTMLImageElement {
  return { naturalWidth: width, naturalHeight: height } as HTMLImageElement
}

describe('export', () => {
  beforeEach(() => {
    vi.mocked(blobToImage).mockReset().mockResolvedValue(makeImg())
    vi.mocked(canvasToBlob)
      .mockReset()
      .mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    jsPDFConstructor.mockClear()
    pdfInstance.addPage.mockClear()
    pdfInstance.addImage.mockClear()
    pdfInstance.text.mockClear()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fake')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    HTMLAnchorElement.prototype.click = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('buildPdf', () => {
    it('embeds each saved JPEG as-is, one page per scan', async () => {
      const file = await buildPdf([makePage('a'), makePage('b')], 'scan', OPTIONS)

      expect(file.name).toBe('scan.pdf')
      expect(file.blob.type).toBe('application/pdf')
      expect(pdfInstance.addPage).toHaveBeenCalledTimes(1)
      expect(pdfInstance.addImage).toHaveBeenCalledTimes(2)
      const [data, format] = pdfInstance.addImage.mock.calls[0] as unknown as [Uint8Array, string]
      expect(format).toBe('JPEG')
      expect(new TextDecoder().decode(data)).toBe('jpeg-bytes')
      // No canvas re-encode for JPEG pages.
      expect(canvasToBlob).not.toHaveBeenCalled()
    })

    it('uses landscape pages for wide scans', async () => {
      vi.mocked(blobToImage).mockResolvedValue(makeImg(300, 100))

      await buildPdf([makePage('a')], 'scan', OPTIONS)

      expect(jsPDFConstructor).toHaveBeenCalledWith(
        expect.objectContaining({ orientation: 'landscape' }),
      )
    })

    it('re-encodes pages when a smaller file is asked for', async () => {
      vi.mocked(canvasToBlob).mockResolvedValue(jpeg('smaller'))

      await buildPdf([makePage('a')], 'scan', { ...OPTIONS, quality: 'small' })

      const [data] = pdfInstance.addImage.mock.calls[0] as unknown as [Uint8Array]
      expect(new TextDecoder().decode(data)).toBe('smaller')
      expect(canvasToBlob).toHaveBeenCalledWith(expect.anything(), 'image/jpeg', 0.55)
    })

    it('lays invisible words over the page, stretched to the printed width', async () => {
      const page = { ...makePage('a'), text: makeText('Invoice') }

      await buildPdf([page], 'scan', { ...OPTIONS, pageSize: 'fit', searchable: true })

      // A 100×200 scan fills a page 420.945×841.89 pt; the word box is 0.15×0.02 of it.
      const [text, x, y, options] = pdfInstance.text.mock.calls[0] as unknown as [
        string,
        number,
        number,
        { renderingMode: string; horizontalScale: number },
      ]
      expect(text).toBe('Invoice ')
      expect(x).toBeCloseTo(42.09, 1)
      expect(y).toBeCloseTo(841.89 * 0.12, 1)
      expect(options.renderingMode).toBe('invisible')
      expect(options.horizontalScale).toBeCloseTo((420.945 * 0.15) / 50, 3)
    })

    it('puts the words of a line on one baseline', async () => {
      const text = makeText('Page One')
      // The "g" in "Page" hangs below the line, so its box reaches lower.
      text.lines[0].words[0].height = 0.03

      await buildPdf([{ ...makePage('a'), text }], 'scan', { ...OPTIONS, searchable: true })

      const baselines = pdfInstance.text.mock.calls.map((call) => (call as unknown[])[2])
      expect(baselines).toHaveLength(2)
      expect(baselines[0]).toBe(baselines[1])
    })

    it('leaves the text out unless asked for it', async () => {
      await buildPdf([{ ...makePage('a'), text: makeText('Invoice') }], 'scan', OPTIONS)
      expect(pdfInstance.text).not.toHaveBeenCalled()
    })

    it('names the failing PDF page', async () => {
      vi.mocked(blobToImage)
        .mockResolvedValueOnce(makeImg())
        .mockRejectedValueOnce(new Error('decode failed'))

      await expect(buildPdf([makePage('a'), makePage('b')], 'scan', OPTIONS)).rejects.toMatchObject(
        {
          code: 'EXPORT_FAILED',
          message: 'Failed to export page 2 of 2.',
        },
      )
    })
  })

  describe('paperFor', () => {
    it('turns paper to match the scan', () => {
      expect(paperFor('letter', { width: 100, height: 200 })).toEqual([612, 792])
      expect(paperFor('letter', { width: 200, height: 100 })).toEqual([792, 612])
    })

    it('keeps the scan’s own shape for "fit"', () => {
      const [width, height] = paperFor('fit', { width: 100, height: 400 })
      expect(height / width).toBeCloseTo(4)
    })
  })

  describe('toPdfText', () => {
    it('keeps Western European text and simplifies the rest', () => {
      expect(toPdfText('Café “naïve” – €5')).toBe('Café “naïve” – €5')
      expect(toPdfText('ﬁnal Łódź')).toBe('final ódz')
      expect(toPdfText('漢字')).toBe('')
    })
  })

  describe('text export', () => {
    it('gives a single page’s text as it is, and labels several', () => {
      const first = { ...makePage('a'), text: makeText('Hello') }
      expect(joinPageText([first])).toBe('Hello')
      expect(joinPageText([first, makePage('b')])).toBe(
        'Page 1\n\nHello\n\n\nPage 2\n\n(No text found)',
      )
    })
  })

  describe('buildImages', () => {
    it('reuses saved JPEGs without re-encoding and numbers multi-page files', async () => {
      const pages = [makePage('a'), makePage('b')]

      const { files, failedPages } = await buildImages(pages, 'jpeg', 'scan')

      expect(failedPages).toEqual([])
      expect(files.map((f) => f.name)).toEqual(['scan-1.jpg', 'scan-2.jpg'])
      expect(files[0].blob).toBe(pages[0].processedBlob)
      expect(canvasToBlob).not.toHaveBeenCalled()
    })

    it('converts to PNG', async () => {
      const { files } = await buildImages([makePage('a')], 'png', 'scan')

      expect(files).toHaveLength(1)
      expect(files[0].name).toBe('scan.png')
      expect(canvasToBlob).toHaveBeenCalledWith(expect.anything(), 'image/png', 0.92)
    })

    it('reports pages that fail while keeping the rest', async () => {
      vi.mocked(canvasToBlob)
        .mockResolvedValueOnce(new Blob(['1']))
        .mockRejectedValueOnce(new Error('encode failed'))
        .mockResolvedValueOnce(new Blob(['3']))

      const { files, failedPages } = await buildImages(
        [makePage('a'), makePage('b'), makePage('c')],
        'png',
        'scan',
      )

      expect(failedPages).toEqual([2])
      expect(files.map((f) => f.name)).toEqual(['scan-1.png', 'scan-3.png'])
    })
  })

  describe('delivery', () => {
    it('defers revoking the object URL so the download can start', () => {
      vi.useFakeTimers()
      downloadBlob(new Blob(['a']), 'a.jpg')
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(60_000)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake')
    })

    it('spaces out multiple downloads', async () => {
      vi.useFakeTimers()
      const done = downloadFiles([
        { blob: new Blob(['1']), name: '1.jpg' },
        { blob: new Blob(['2']), name: '2.jpg' },
      ])
      expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(300)
      await done
      expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(2)
    })

    it('only offers sharing where the browser can share files', () => {
      expect(canShareFormat('pdf')).toBe(false)

      Object.defineProperty(navigator, 'share', { value: vi.fn(), configurable: true })
      Object.defineProperty(navigator, 'canShare', { value: vi.fn(() => true), configurable: true })
      try {
        expect(canShareFormat('pdf')).toBe(true)
      } finally {
        Reflect.deleteProperty(navigator, 'share')
        Reflect.deleteProperty(navigator, 'canShare')
      }
    })
  })

  describe('sanitizeFilename', () => {
    it('replaces characters file systems reject but keeps other letters', () => {
      expect(sanitizeFilename('Scan 25/11/2026, 13:42:59')).toBe('Scan 25-11-2026, 13-42-59')
      expect(sanitizeFilename('Reçu été 東京')).toBe('Reçu été 東京')
      expect(sanitizeFilename('  ..secret?  ')).toBe('secret')
    })
  })
})
