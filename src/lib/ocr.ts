/** On-device text recognition. Tesseract runs in its own worker, from files the app hosts. */
import type { Worker as TesseractWorker } from 'tesseract.js'
import type { PageText, TextLine } from '../types'
import { ERROR_MESSAGES, ScannerError } from './errors'
import { blobToImage, canvasToBlob, scaleToFit, sourceSize } from './image'
import type { OcrLanguage } from './settings'

const ASSET_PATH = `${import.meta.env.BASE_URL}tesseract/${__TESSERACT_VERSION__}`
/** Beyond roughly 300 dpi for A4, recognition only gets slower. */
const OCR_MAX_SIDE = 3500
/** Words below this are usually specks, shadows or parts of pictures. */
const MIN_CONFIDENCE = 40
/** The engine holds over 100 MB, so it's released when nothing needs it. */
const IDLE_TIMEOUT_MS = 60_000

export const OCR_LANGUAGES: { id: OcrLanguage; label: string }[] = [
  { id: 'eng', label: 'English' },
  { id: 'spa', label: 'Spanish' },
  { id: 'fra', label: 'French' },
  { id: 'deu', label: 'German' },
  { id: 'ita', label: 'Italian' },
  { id: 'por', label: 'Portuguese' },
]

interface OcrBox {
  x0: number
  y0: number
  x1: number
  y1: number
}
/** The part of Tesseract's result this app reads. */
export interface OcrBlock {
  paragraphs: { lines: { words: { text: string; confidence: number; bbox: OcrBox }[] }[] }[]
}

const round = (value: number) => Math.round(value * 1e4) / 1e4

/** Keeps confident words, with boxes as fractions of the image. */
export function toPageText(
  blocks: OcrBlock[] | null,
  { width, height }: { width: number; height: number },
  language: string,
): PageText {
  const lines: TextLine[] = []
  const paragraphs: string[] = []

  for (const paragraph of (blocks ?? []).flatMap((block) => block.paragraphs)) {
    const paragraphLines: string[] = []
    for (const line of paragraph.lines) {
      const words = line.words
        .filter((word) => word.confidence >= MIN_CONFIDENCE && word.text.trim() !== '')
        .map(({ text, bbox }) => ({
          text: text.trim(),
          x: round(bbox.x0 / width),
          y: round(bbox.y0 / height),
          width: round((bbox.x1 - bbox.x0) / width),
          height: round((bbox.y1 - bbox.y0) / height),
        }))
      if (words.length === 0) continue
      lines.push({ words })
      paragraphLines.push(words.map((word) => word.text).join(' '))
    }
    if (paragraphLines.length > 0) paragraphs.push(paragraphLines.join('\n'))
  }

  return { text: paragraphs.join('\n\n'), lines, language }
}

let engine: { language: OcrLanguage; worker: Promise<TesseractWorker> } | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
/** The engine reads one page at a time; later requests wait their turn. */
let queue: Promise<unknown> = Promise.resolve()

async function releaseEngine(): Promise<void> {
  const current = engine
  engine = null
  try {
    await (await current?.worker)?.terminate()
  } catch {
    // It never started, so there's nothing to stop.
  }
}

async function getEngine(language: OcrLanguage): Promise<TesseractWorker> {
  if (idleTimer) clearTimeout(idleTimer)
  if (engine?.language === language) return engine.worker
  if (engine) await releaseEngine()

  const start = async () => {
    const { createWorker, OEM } = await import('tesseract.js')
    const base = new URL(ASSET_PATH, location.href).href
    return createWorker(language, OEM.LSTM_ONLY, {
      workerPath: `${base}/worker.min.js`,
      corePath: base,
      langPath: `${base}/lang`,
      // Same-origin files don't need the cross-origin Blob workaround, and the
      // service worker already caches them.
      workerBlobURL: false,
      cacheMethod: 'none',
      // Failures also reject the call that caused them, which is handled there.
      errorHandler: () => undefined,
    })
  }
  engine = { language, worker: start() }
  return engine.worker
}

async function recognize(image: Blob, language: OcrLanguage): Promise<PageText> {
  try {
    const decoded = await blobToImage(image)
    let size = sourceSize(decoded)
    let input = image
    if (Math.max(size.width, size.height) > OCR_MAX_SIDE) {
      const canvas = scaleToFit(decoded, OCR_MAX_SIDE)
      size = { width: canvas.width, height: canvas.height }
      input = await canvasToBlob(canvas)
    }
    const worker = await getEngine(language)
    const { data } = await worker.recognize(input, {}, { blocks: true, text: false })
    return toPageText(data.blocks, size, language)
  } catch (err) {
    // Start clean next time, whether the engine or the page was at fault.
    void releaseEngine()
    throw new ScannerError('OCR_FAILED', ERROR_MESSAGES.OCR_FAILED, { cause: err })
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => void releaseEngine(), IDLE_TIMEOUT_MS)
  }
}

/** Reads the text on a page image. Calls are queued and run one at a time. */
export function recognizeText(image: Blob, language: OcrLanguage): Promise<PageText> {
  const run = queue.then(() => recognize(image, language))
  queue = run.catch(() => undefined)
  return run
}
