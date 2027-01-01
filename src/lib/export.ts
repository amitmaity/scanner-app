import type { jsPDF } from 'jspdf'
import type { Page, PageText } from '../types'
import { ScannerError } from './errors'
import { blobToImage, canvasToBlob, OUTPUT_JPEG_QUALITY, scaleToFit, sourceSize } from './image'
import type { PageSize, PdfQuality } from './settings'

export type ExportFormat = 'pdf' | 'jpeg' | 'png' | 'txt'

export interface ExportFile {
  blob: Blob
  name: string
}

export type ExportProgress = (current: number, total: number) => void

const MIME_TYPES: Record<ExportFormat, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  txt: 'text/plain',
}
const EXTENSIONS: Record<ExportFormat, string> = { pdf: 'pdf', jpeg: 'jpg', png: 'png', txt: 'txt' }

/** Portrait paper sizes in points. */
const PAPER: Record<Exclude<PageSize, 'fit'>, readonly [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  legal: [612, 1008],
}
/** Long side of a "fit to scan" page, so an uncropped A4 scan prints at full size. */
const FIT_LONG_SIDE = 841.89

/** Smaller files re-encode the saved image; "best" embeds it untouched. */
const COMPRESSION: Record<Exclude<PdfQuality, 'best'>, { maxSide: number; quality: number }> = {
  balanced: { maxSide: 2000, quality: 0.75 },
  small: { maxSide: 1400, quality: 0.55 },
}

const DOWNLOAD_REVOKE_MS = 60_000
/** Gap between multi-file downloads; back-to-back clicks get dropped. */
const DOWNLOAD_SPACING_MS = 300
const MAX_FILENAME_LENGTH = 100

/** Replaces characters that file systems reject, keeping letters in any language. */
export function sanitizeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, MAX_FILENAME_LENGTH)
}

export function exportFailureError(failedPages: number[]): ScannerError {
  const noun = failedPages.length === 1 ? 'page' : 'pages'
  return new ScannerError('EXPORT_FAILED', `Failed to export ${noun} ${failedPages.join(', ')}.`)
}

function pageImage(page: Page): Blob {
  return page.processedBlob ?? page.originalBlob
}

interface JpegImage {
  data: Uint8Array
  width: number
  height: number
}

/** The page as JPEG bytes. At "best" quality, saved pages (already JPEG) are
 * embedded as they are: re-encoding would only lose quality. */
async function jpegForPdf(page: Page, quality: PdfQuality): Promise<JpegImage> {
  const blob = pageImage(page)
  const image = await blobToImage(blob)
  if (quality === 'best' && blob.type === 'image/jpeg') {
    return { data: new Uint8Array(await blob.arrayBuffer()), ...sourceSize(image) }
  }
  const { maxSide, quality: jpegQuality } =
    quality === 'best' ? { maxSide: Infinity, quality: OUTPUT_JPEG_QUALITY } : COMPRESSION[quality]
  const canvas = scaleToFit(image, maxSide)
  const jpeg = await canvasToBlob(canvas, 'image/jpeg', jpegQuality)
  return {
    data: new Uint8Array(await jpeg.arrayBuffer()),
    width: canvas.width,
    height: canvas.height,
  }
}

/** Paper dimensions for an image, turned to match the image's orientation. */
export function paperFor(
  size: PageSize,
  image: { width: number; height: number },
): [number, number] {
  if (size === 'fit') {
    const scale = FIT_LONG_SIDE / Math.max(image.width, image.height)
    return [image.width * scale, image.height * scale]
  }
  const [short, long] = PAPER[size]
  return image.width > image.height ? [long, short] : [short, long]
}

/**
 * Text the PDF's built-in font can hold. Anything outside Windows-1252 loses
 * its accents or, failing that, is dropped, rather than turning into garbage.
 */
export function toPdfText(text: string): string {
  const supported =
    /[\x20-\x7e\xa0-\xff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/
  return [...text.normalize('NFKC')]
    .map((char) => {
      if (supported.test(char)) return char
      return [...char.normalize('NFKD')].filter((c) => supported.test(c)).join('')
    })
    .join('')
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Lays invisible words over the page image, so the PDF can be searched and copied from. */
function addTextLayer(pdf: jsPDF, text: PageText, image: Box): void {
  pdf.setFont('helvetica', 'normal')
  for (const { words } of text.lines) {
    if (words.length === 0) continue
    // One size and baseline per line: word boxes differ with each word's
    // letters, and readers would take uneven words for separate lines.
    const bottoms = words.map((word) => word.y + word.height).sort((a, b) => a - b)
    const baseline = image.y + bottoms[Math.floor((bottoms.length - 1) / 2)] * image.height
    const size = Math.max(...words.map((word) => word.height)) * image.height
    if (size <= 0) continue
    pdf.setFontSize(size)

    for (const word of words) {
      const content = toPdfText(word.text)
      const width = word.width * image.width
      if (!content || width <= 0) continue
      // The trailing space keeps words apart when text is copied out.
      pdf.text(`${content} `, image.x + word.x * image.width, baseline, {
        renderingMode: 'invisible',
        // Stretches the built-in font so a selection covers the word as printed.
        horizontalScale: width / pdf.getTextWidth(content),
      })
    }
  }
}

export interface PdfOptions {
  pageSize: PageSize
  quality: PdfQuality
  /** Include the pages' recognised text, where they have any. */
  searchable: boolean
}

export async function buildPdf(
  pages: Page[],
  baseName: string,
  options: PdfOptions,
  onProgress?: ExportProgress,
): Promise<ExportFile> {
  if (pages.length === 0) throw new ScannerError('EXPORT_FAILED')

  // jsPDF is large and only needed here, so it loads on first export.
  const { jsPDF } = await import('jspdf')
  let pdf: jsPDF | null = null

  for (const [i, page] of pages.entries()) {
    onProgress?.(i + 1, pages.length)
    let image: JpegImage
    try {
      image = await jpegForPdf(page, options.quality)
    } catch (err) {
      throw new ScannerError(
        'EXPORT_FAILED',
        `Failed to export page ${i + 1} of ${pages.length}.`,
        { cause: err },
      )
    }

    const [pageWidth, pageHeight] = paperFor(options.pageSize, image)
    const orientation = pageWidth > pageHeight ? 'landscape' : 'portrait'
    if (!pdf) {
      pdf = new jsPDF({ orientation, unit: 'pt', format: [pageWidth, pageHeight] })
    } else {
      pdf.addPage([pageWidth, pageHeight], orientation)
    }

    const ratio = Math.min(pageWidth / image.width, pageHeight / image.height)
    const width = image.width * ratio
    const height = image.height * ratio
    const box = { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height }
    pdf.addImage(image.data, 'JPEG', box.x, box.y, box.width, box.height)
    if (options.searchable && page.text) addTextLayer(pdf, page.text, box)
  }

  if (!pdf) throw new ScannerError('EXPORT_FAILED')
  return { blob: pdf.output('blob'), name: `${baseName}.pdf` }
}

/** The recognised text of several pages, with a heading for each when there's more than one. */
export function joinPageText(pages: Page[]): string {
  if (pages.length === 1) return pages[0].text?.text ?? ''
  return pages
    .map((page, i) => `Page ${i + 1}\n\n${page.text?.text || '(No text found)'}`)
    .join('\n\n\n')
}

export function buildText(pages: Page[], baseName: string): ExportFile {
  const blob = new Blob([joinPageText(pages)], { type: MIME_TYPES.txt })
  return { blob, name: `${baseName}.${EXTENSIONS.txt}` }
}

export interface ImageExportResult {
  files: ExportFile[]
  /** 1-based numbers of pages that couldn't be converted. */
  failedPages: number[]
}

export async function buildImages(
  pages: Page[],
  format: 'jpeg' | 'png',
  baseName: string,
  onProgress?: ExportProgress,
): Promise<ImageExportResult> {
  const files: ExportFile[] = []
  const failedPages: number[] = []

  for (let i = 0; i < pages.length; i++) {
    onProgress?.(i + 1, pages.length)
    try {
      const source = pageImage(pages[i])
      const blob =
        format === 'jpeg' && source.type === 'image/jpeg'
          ? source
          : await canvasToBlob(
              scaleToFit(await blobToImage(source)),
              MIME_TYPES[format],
              OUTPUT_JPEG_QUALITY,
            )
      const suffix = pages.length > 1 ? `-${i + 1}` : ''
      files.push({ blob, name: `${baseName}${suffix}.${EXTENSIONS[format]}` })
    } catch {
      failedPages.push(i + 1)
    }
  }

  return { files, failedPages }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_MS)
}

export async function downloadFiles(files: ExportFile[]): Promise<void> {
  for (let i = 0; i < files.length; i++) {
    if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, DOWNLOAD_SPACING_MS))
    downloadBlob(files[i].blob, files[i].name)
  }
}

function toFiles(files: ExportFile[]): File[] {
  return files.map((f) => new File([f.blob], f.name, { type: f.blob.type }))
}

function canShareFile(name: string, type: string): boolean {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false
  }
  try {
    return navigator.canShare({ files: [new File([], name, { type })] })
  } catch {
    return false
  }
}

/** Whether this device can hand files of `format` to the system share sheet. */
export function canShareFormat(format: ExportFormat): boolean {
  return canShareFile(`scan.${EXTENSIONS[format]}`, MIME_TYPES[format])
}

export function canShareContact(): boolean {
  return canShareFile('contact.vcf', 'text/vcard')
}

export async function shareFiles(files: ExportFile[], title: string): Promise<void> {
  await navigator.share({ files: toFiles(files), title })
}
