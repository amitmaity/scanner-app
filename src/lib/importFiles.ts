/** Turns picked files into page images: photos as they are, PDFs one image per page. */
import { ScannerError } from './errors'
import {
  CAPTURE_JPEG_QUALITY,
  canvasToBlob,
  createCanvas,
  get2d,
  normalizeImageOrientation,
  type NormalizedImage,
} from './image'

export const IMPORT_ACCEPT = 'image/*,application/pdf'

/** Long side PDF pages are rendered at: about 200 dpi for A4. */
const PDF_PAGE_SIDE = 2339
const PDFJS_PATH = `${import.meta.env.BASE_URL}pdfjs/${__PDFJS_VERSION__}`

export interface ImportedImage extends NormalizedImage {
  /** `pdf` pages are already flat and clean, so they skip edge detection and filters. */
  kind: 'photo' | 'pdf'
}

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

async function loadPdfJs() {
  // Large and only needed here, so both parts load on first use.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs
}

export async function* readPdf(file: File): AsyncGenerator<ImportedImage> {
  const pdfjs = await loadPdfJs()
  const base = new URL(PDFJS_PATH, location.href).href
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: `${base}/cmaps/`,
    iccUrl: `${base}/iccs/`,
    standardFontDataUrl: `${base}/standard_fonts/`,
    wasmUrl: `${base}/wasm/`,
  })
  try {
    const pdf = await task.promise
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({
        scale: PDF_PAGE_SIDE / Math.max(natural.width, natural.height),
      })
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
      const context = get2d(canvas)
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      // "print" draws in one go; "display" waits for screen refreshes, which
      // stop when the user switches to another app or tab.
      await page.render({ canvas, canvasContext: context, viewport, intent: 'print' }).promise
      page.cleanup()
      const blob = await canvasToBlob(canvas, 'image/jpeg', CAPTURE_JPEG_QUALITY)
      yield { blob, canvas, width: canvas.width, height: canvas.height, kind: 'pdf' }
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'PasswordException') {
      throw new ScannerError(
        'IMPORT_FAILED',
        `“${file.name}” is password-protected. Remove the password and try again.`,
        { cause: err },
      )
    }
    throw err
  } finally {
    await task.destroy()
  }
}

/** Every page image in `file`, one at a time so a long PDF never sits in memory at once. */
export async function* readImportFile(file: File): AsyncGenerator<ImportedImage> {
  if (isPdf(file)) yield* readPdf(file)
  else yield { ...(await normalizeImageOrientation(file)), kind: 'photo' }
}
