import { create } from 'zustand'
import { ERROR_MESSAGES, normalizeError, persistFailureError, type AppError } from '../lib/errors'
import { createThumbnail, PREVIEW_MAX_SIDE, renderPage } from '../lib/filters'
import { capturesFromImport } from '../lib/captures'
import { defaultCorners } from '../lib/geometry'
import { loadOpenCV } from '../lib/cv/client'
import { blobToImage, canvasToBlob, sourceSize } from '../lib/image'
import { isPdf, readImportFile } from '../lib/importFiles'
import { createLock } from '../lib/lock'
import { recognizeText } from '../lib/ocr'
import { perspectiveCorrect } from '../lib/perspective'
import { loadSettings, saveSettings, type OcrLanguage, type Settings } from '../lib/settings'
import {
  deleteDocument,
  deletePageBlobs,
  loadDocuments,
  requestPersistentStorage,
  saveDocument,
  saveDocumentMetadata,
  saveThumbnail,
} from '../lib/storage'
import { remapStrokes } from '../lib/strokes'
import {
  createId,
  DEFAULT_FILTER,
  defaultFilterFor,
  type AppStep,
  type CaptureInput,
  type FilterMode,
  type FilterSettings,
  type Page,
  type PendingCapture,
  type Point,
  type ScanDocument,
  type ScanMode,
  type Stroke,
} from '../types'

export type OpenCvStatus = 'idle' | 'loading' | 'ready' | 'error'

const TOAST_DISMISS_MS = 6000
const PREVIEW_JPEG_QUALITY = 0.85
export const MAX_NAME_LENGTH = 100

interface RemovedPage {
  page: Page
  index: number
}

export function pagesDeletedMessage(count: number): string {
  return count === 1 ? 'Page deleted.' : `${count} pages deleted.`
}

let toastTimer: ReturnType<typeof setTimeout> | null = null

/** Bumped for every preview run so a slower, older run can't overwrite the
 * result of a newer one or clear `isPreviewing` while the newer one is busy. */
let enhanceRequestId = 0

/** Every change to a saved scan runs under this lock and starts from the latest
 * copy. Pages are saved in the background while the user keeps scanning, so
 * two overlapping changes could otherwise each write a copy missing the other's. */
const exclusive = createLock()

/** Scans deleted this session: photos still being processed for one are dropped. */
const removedDocumentIds = new Set<string>()

function clearToastTimer() {
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
}

function revokeThumbnails(doc: ScanDocument) {
  for (const page of doc.pages) {
    if (page.thumbnailUrl) URL.revokeObjectURL(page.thumbnailUrl)
  }
}

function replaceDocument(documents: ScanDocument[], doc: ScanDocument): ScanDocument[] {
  return documents.map((d) => (d.id === doc.id ? doc : d))
}

export interface MarkupSession {
  pageId: string
  /** The page with its filter, before cleanup, markup and rotation. */
  base: HTMLCanvasElement
  strokes: Stroke[]
  rotation: number
}

export interface BulkProgress {
  label: string
  current: number
  total: number
}

export interface CaptureFailure {
  count: number
  message: string
}

export interface RecognizeOptions {
  language?: OcrLanguage
  /** Read pages again even if they already have text. */
  force?: boolean
  onProgress?: (current: number, total: number) => void
  /** Stops before the next page, rejecting with an `AbortError`. */
  signal?: AbortSignal
}

interface ScannerState {
  step: AppStep
  settings: Settings
  documents: ScanDocument[]
  /** A new scan with no pages yet. Kept out of `documents` (and so off the home
   * list) until its first page is saved. */
  draftDocument: ScanDocument | null
  currentDocumentId: string | null
  pendingCapture: PendingCapture | null
  /** The page open on the review screen. */
  reviewPageId: string | null
  /** The page open in the cleanup and markup editor. */
  markup: MarkupSession | null
  /** Photos taken or imported that are still being turned into pages. */
  processingCount: number
  /** Files are being read into pages. */
  isImporting: boolean
  /** Photos that couldn't be saved. Kept apart from `error`, which other
   * messages replace, because losing sight of these means losing pages. */
  captureFailure: CaptureFailure | null
  /** A change being applied to several saved pages. */
  bulk: BulkProgress | null
  /** The page being re-edited: saving replaces it instead of adding a page. */
  editingPageId: string | null
  /** Perspective-corrected pixels of the pending capture, before any filter.
   * Kept unencoded so the saved page goes through only one lossy encode. */
  cropped: HTMLCanvasElement | null
  /** Reduced-size render of `cropped` with `workingFilter` applied. */
  previewBlob: Blob | null
  workingFilter: FilterSettings
  /** Cropping or saving: blocks navigation and the save button. */
  isProcessing: boolean
  /** Rendering the preview. Doesn't block saving, which renders full size itself. */
  isPreviewing: boolean
  error: AppError | null
  opencvStatus: OpenCvStatus

  hydrate: () => Promise<void>
  preloadOpenCV: () => Promise<void>
  newDocument: () => void
  openDocument: (id: string) => void
  goHome: () => void
  /** Opens the camera to add a page to the current document. */
  startCapture: () => void
  showPages: () => void
  retake: () => void
  backToCrop: () => void
  updateSettings: (settings: Partial<Settings>) => void
  /** Shows one page full size with its editing tools. */
  reviewPage: (pageId: string) => void
  /** Opens a saved page's crop or filter. */
  editPage: (pageId: string, screen?: 'crop' | 'enhance') => Promise<void>
  /** Leaves an edit or retake without changing the page. */
  cancelEdit: () => void
  /** Opens the camera to replace a page's photo. */
  retakePage: (pageId: string) => void
  /** Turns photos into pages of the current scan, in the background and in order. */
  addCaptures: (captures: CaptureInput[]) => Promise<void>
  retryFailedCaptures: () => Promise<void>
  discardFailedCaptures: () => void
  /** Adds photos and PDF pages to the current scan, or to a new one. */
  importFiles: (files: File[], mode?: ScanMode) => Promise<void>
  openMarkup: (pageId: string) => Promise<void>
  saveMarkup: (strokes: Stroke[]) => Promise<void>
  rotatePages: (pageIds: string[]) => Promise<void>
  filterPages: (pageIds: string[], mode: FilterMode) => Promise<void>
  /** Reads the text on pages of the current scan, skipping any already read. */
  recognizePages: (pageIds: string[], options?: RecognizeOptions) => Promise<Page[]>
  setPendingCapture: (capture: PendingCapture) => void
  updateCorners: (corners: Point[]) => void
  confirmCrop: () => Promise<void>
  setFilter: (filter: Partial<FilterSettings>) => void
  applyEnhancement: () => Promise<void>
  /** Adds the pending capture as a page, or replaces the page being edited. */
  savePage: () => Promise<void>
  deletePages: (pageIds: string[]) => Promise<void>
  restorePages: (documentId: string, pages: RemovedPage[]) => Promise<void>
  reorderPages: (fromIndex: number, toIndex: number) => Promise<void>
  renameDocument: (id: string, name: string) => Promise<void>
  /** Copies one or more scans' pages, in order, into a new scan. */
  copyDocuments: (ids: string[], name: string) => Promise<void>
  clearPending: () => void
  setError: (error: AppError | null) => void
}

export function selectCurrentDocument(
  state: Pick<ScannerState, 'documents' | 'draftDocument' | 'currentDocumentId'>,
): ScanDocument | null {
  const { documents, draftDocument, currentDocumentId } = state
  if (!currentDocumentId) return null
  return (
    documents.find((d) => d.id === currentDocumentId) ??
    (draftDocument?.id === currentDocumentId ? draftDocument : null)
  )
}

function createEmptyDocument(): ScanDocument {
  const now = Date.now()
  return {
    id: createId(),
    name: `Scan ${new Date(now).toLocaleString()}`,
    pages: [],
    createdAt: now,
    updatedAt: now,
  }
}

function findDocument(id: string): ScanDocument | undefined {
  return useScannerStore.getState().documents.find((d) => d.id === id)
}

function findPage(pageId: string): { doc: ScanDocument; page: Page } | null {
  for (const doc of useScannerStore.getState().documents) {
    const page = doc.pages.find((p) => p.id === pageId)
    if (page) return { doc, page }
  }
  return null
}

/** Puts a saved scan into the list, replacing the draft it came from. */
function commitDocument(updated: ScanDocument) {
  useScannerStore.setState((s) => ({
    documents: s.documents.some((d) => d.id === updated.id)
      ? replaceDocument(s.documents, updated)
      : [updated, ...s.documents],
    draftDocument: s.draftDocument?.id === updated.id ? null : s.draftDocument,
  }))
}

function withPage(doc: ScanDocument, page: Page): ScanDocument {
  return {
    ...doc,
    pages: doc.pages.map((p) => (p.id === page.id ? page : p)),
    updatedAt: Date.now(),
  }
}

/** Renders a cropped page once at full size and encodes it once. */
async function renderFinal(
  cropped: HTMLCanvasElement,
  filter: FilterSettings,
  strokes: Stroke[],
): Promise<Pick<Page, 'processedBlob' | 'thumbnailBlob' | 'thumbnailUrl'>> {
  const full = await renderPage(cropped, filter, { strokes })
  const processedBlob = await canvasToBlob(full)
  const thumbnailBlob = await createThumbnail(full)
  return { processedBlob, thumbnailBlob, thumbnailUrl: URL.createObjectURL(thumbnailBlob) }
}

async function pageCorners(page: Page): Promise<Point[]> {
  if (page.corners.length === 4) return page.corners
  const { width, height } = sourceSize(await blobToImage(page.originalBlob))
  return defaultCorners(width, height)
}

/**
 * Re-renders a saved page from its original photo with some settings changed.
 * Does nothing if the page is deleted in the meantime.
 */
async function rebuildPage(
  pageId: string,
  change: (page: Page) => Partial<Pick<Page, 'filter' | 'strokes'>>,
): Promise<void> {
  const found = findPage(pageId)
  if (!found) return
  const edited: Page = { ...found.page, ...change(found.page) }
  const cropped = await perspectiveCorrect(edited.originalBlob, await pageCorners(edited))
  const images = await renderFinal(cropped, edited.filter, edited.strokes)

  await exclusive(async () => {
    const doc = findDocument(found.doc.id)
    const latest = doc?.pages.find((p) => p.id === pageId)
    if (!doc || !latest) {
      if (images.thumbnailUrl) URL.revokeObjectURL(images.thumbnailUrl)
      return
    }
    const updated = withPage(doc, { ...edited, ...images, text: null })
    try {
      await saveDocument(updated, { replacePageIds: [pageId] })
    } catch (err) {
      if (images.thumbnailUrl) URL.revokeObjectURL(images.thumbnailUrl)
      throw err
    }
    commitDocument(updated)
    if (latest.thumbnailUrl) URL.revokeObjectURL(latest.thumbnailUrl)
  })
  queueForReading([pageId])
}

/** Strokes of the page being edited, moved to match the crop being tried out. A
 * retaken photo starts clean. */
function workingStrokes({
  editingPageId,
  pendingCapture,
}: Pick<ScannerState, 'editingPageId' | 'pendingCapture'>): Stroke[] {
  const page = editingPageId ? findPage(editingPageId)?.page : undefined
  if (!page || !pendingCapture || pendingCapture.blob !== page.originalBlob) return []
  return remapStrokes(page.strokes, page.corners, pendingCapture.corners)
}

interface CaptureJob {
  /** The scan as it was when the photo was taken; still a draft for the first page. */
  doc: ScanDocument
  capture: CaptureInput
}

let captureQueue: Promise<void> = Promise.resolve()
/** Photos that couldn't be saved, kept so they can be tried again. */
let failedJobs: CaptureJob[] = []

async function saveCapture({ doc, capture }: CaptureJob): Promise<void> {
  const cropped = await perspectiveCorrect(capture.blob, capture.corners)
  const images = await renderFinal(cropped, capture.filter, [])
  const page: Page = {
    id: createId(),
    originalBlob: capture.blob,
    corners: capture.corners,
    filter: capture.filter,
    strokes: [],
    mode: capture.mode,
    text: null,
    createdAt: Date.now(),
    ...images,
  }
  await exclusive(async () => {
    try {
      if (removedDocumentIds.has(doc.id)) throw new DocumentRemoved()
      const { draftDocument } = useScannerStore.getState()
      const latest = findDocument(doc.id) ?? (draftDocument?.id === doc.id ? draftDocument : doc)
      const updated = { ...latest, pages: [...latest.pages, page], updatedAt: Date.now() }
      await saveDocument(updated)
      commitDocument(updated)
    } catch (err) {
      if (page.thumbnailUrl) URL.revokeObjectURL(page.thumbnailUrl)
      if (!(err instanceof DocumentRemoved)) throw err
    }
  })
  queueForReading([page.id])
}

class DocumentRemoved extends Error {}

function enqueueCaptures(jobs: CaptureJob[]): Promise<void> {
  useScannerStore.setState((s) => ({ processingCount: s.processingCount + jobs.length }))
  captureQueue = captureQueue.then(async () => {
    for (const job of jobs) {
      try {
        await saveCapture(job)
      } catch (err) {
        failedJobs.push(job)
        reportFailedCaptures(err)
      } finally {
        useScannerStore.setState((s) => ({ processingCount: s.processingCount - 1 }))
      }
    }
    void requestPersistentStorage()
  })
  return captureQueue
}

function reportFailedCaptures(err: unknown) {
  const { message } = normalizeError(err, 'PERSIST_FAILED')
  useScannerStore.setState({ captureFailure: { count: failedJobs.length, message } })
}

/** Pages waiting to have their text read in the background, newest last. */
const unreadPageIds = new Set<string>()
/** On launch, only the latest unread pages are picked up, so a big older
 * library doesn't keep the device busy. */
const MAX_LAUNCH_BACKLOG = 20
/** Reading is heavy work; these screens need the processor for themselves. */
const FOREGROUND_STEPS: ReadonlySet<AppStep> = new Set(['capture', 'crop', 'enhance', 'markup'])
let isReading = false

function queueForReading(pageIds: string[]) {
  for (const id of pageIds) unreadPageIds.add(id)
  void readInBackground()
}

interface Reading {
  image: Blob
  language: OcrLanguage
  done: Promise<void>
}

const readings = new Map<string, Reading>()

/** Reads a page's text, joining a read of the same page that's already under way. */
async function readPage(pageId: string, language: OcrLanguage): Promise<void> {
  const page = findPage(pageId)?.page
  if (!page) return
  const image = page.processedBlob ?? page.originalBlob
  const current = readings.get(pageId)
  if (current && current.image === image && current.language === language) return current.done

  const reading: Reading = { image, language, done: storeText(pageId, image, language) }
  readings.set(pageId, reading)
  try {
    await reading.done
  } finally {
    if (readings.get(pageId) === reading) readings.delete(pageId)
  }
}

/** Stores a page's text unless the page changed while it was being read. */
async function storeText(pageId: string, image: Blob, language: OcrLanguage): Promise<void> {
  const text = await recognizeText(image, language)
  await exclusive(async () => {
    const latest = findPage(pageId)
    if (!latest || (latest.page.processedBlob ?? latest.page.originalBlob) !== image) return
    const updated: ScanDocument = {
      ...latest.doc,
      pages: latest.doc.pages.map((p) => (p.id === pageId ? { ...p, text } : p)),
    }
    commitDocument(updated)
    await saveDocumentMetadata(updated)
  })
}

async function readInBackground(): Promise<void> {
  if (isReading) return
  isReading = true
  try {
    for (;;) {
      const { settings, step, processingCount, isImporting, bulk } = useScannerStore.getState()
      const isBusy = processingCount > 0 || isImporting || bulk !== null
      if (!settings.autoOcr || isBusy || FOREGROUND_STEPS.has(step)) return
      const next = unreadPageIds.values().next().value
      if (next === undefined) return
      // Removed first, so a page that can't be read isn't tried forever.
      unreadPageIds.delete(next)
      const page = findPage(next)?.page
      if (page && !page.text) await readPage(next, settings.ocrLanguage)
    }
  } catch {
    // Nobody asked for this, so nobody is told. Opening the page's text or
    // exporting it tries again and reports what goes wrong.
  } finally {
    isReading = false
  }
}

const EMPTY_WORKSPACE = {
  pendingCapture: null,
  editingPageId: null,
  cropped: null,
  previewBlob: null,
  isPreviewing: false,
  markup: null,
} as const

export const useScannerStore = create<ScannerState>((set, get) => ({
  step: 'home',
  documents: [],
  draftDocument: null,
  currentDocumentId: null,
  ...EMPTY_WORKSPACE,
  settings: loadSettings(),
  reviewPageId: null,
  processingCount: 0,
  isImporting: false,
  captureFailure: null,
  bulk: null,
  workingFilter: { ...DEFAULT_FILTER },
  isProcessing: false,
  error: null,
  opencvStatus: 'idle',

  updateSettings: (changes) => {
    const settings = { ...get().settings, ...changes }
    set({ settings })
    saveSettings(settings)
  },

  setError: (error) => {
    clearToastTimer()
    set({ error })
    // Errors offering a retry stay until handled; notices (even with an Undo
    // action) and plain errors fade.
    const autoDismiss = error && !error.critical && (!error.retry || error.tone === 'info')
    if (autoDismiss) {
      toastTimer = setTimeout(() => {
        useScannerStore.setState({ error: null })
        toastTimer = null
      }, TOAST_DISMISS_MS)
    }
  },

  hydrate: async () => {
    try {
      const { documents: loaded, skippedPages } = await loadDocuments()
      // Merge rather than replace: a scan saved while loading was still in
      // progress must survive. Prefer the in-memory copy of any duplicate.
      const inMemoryIds = new Set(get().documents.map((d) => d.id))
      const fresh: ScanDocument[] = []
      for (const doc of loaded) {
        if (inMemoryIds.has(doc.id)) revokeThumbnails(doc)
        else fresh.push(doc)
      }
      set((state) => ({ documents: [...state.documents, ...fresh] }))
      if (skippedPages > 0) {
        get().setError({
          message: `${skippedPages} saved page${skippedPages === 1 ? '' : 's'} could not be restored.`,
        })
      }
      void backfillThumbnails()
      queueForReading(
        get()
          .documents.flatMap((d) => d.pages)
          .filter((p) => !p.text)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, MAX_LAUNCH_BACKLOG)
          .map((p) => p.id),
      )
    } catch (err) {
      get().setError({
        ...persistFailureError(err, () => {
          void get().hydrate()
        }),
        message: normalizeError(err, 'STORAGE_UNAVAILABLE').message,
        critical: true,
      })
    }
  },

  preloadOpenCV: async () => {
    if (get().opencvStatus === 'loading' || get().opencvStatus === 'ready') return
    set({ opencvStatus: 'loading' })
    try {
      await loadOpenCV()
      set({ opencvStatus: 'ready' })
      // Only clear the toast this loader raised — never unrelated errors.
      if (get().error?.source === 'opencv') get().setError(null)
    } catch (err) {
      const { message } = normalizeError(err, 'OPENCV_LOAD_FAILED')
      set({ opencvStatus: 'error' })
      get().setError({
        message,
        source: 'opencv',
        retry: () => {
          void get().preloadOpenCV()
        },
        critical: true,
      })
    }
  },

  newDocument: () => {
    clearToastTimer()
    get().clearPending()
    const doc = createEmptyDocument()
    set({
      ...EMPTY_WORKSPACE,
      draftDocument: doc,
      currentDocumentId: doc.id,
      step: 'capture',
      error: null,
    })
  },

  openDocument: (id) => {
    clearToastTimer()
    get().clearPending()
    set({
      ...EMPTY_WORKSPACE,
      draftDocument: null,
      currentDocumentId: id,
      step: 'pages',
      error: null,
    })
  },

  goHome: () => {
    get().clearPending()
    set({
      step: 'home',
      currentDocumentId: null,
      draftDocument: null,
      editingPageId: null,
      reviewPageId: null,
    })
  },

  startCapture: () => {
    get().clearPending()
    set({ step: 'capture', editingPageId: null })
  },

  showPages: () => {
    get().clearPending()
    set({ step: 'pages', editingPageId: null, reviewPageId: null })
  },

  reviewPage: (pageId) => {
    get().clearPending()
    set({ step: 'review', editingPageId: null, reviewPageId: pageId })
  },

  cancelEdit: () => {
    const pageId = get().editingPageId ?? get().markup?.pageId
    if (pageId) get().reviewPage(pageId)
    else get().showPages()
  },

  retakePage: (pageId) => {
    get().clearPending()
    set({ step: 'capture', editingPageId: pageId })
  },

  // Keeps `editingPageId`: retaking while editing replaces that page's photo.
  retake: () => {
    get().clearPending()
    set({ step: 'capture' })
  },

  // Keeps the capture, corners and filter; only the crop is redone.
  backToCrop: () => {
    set({ step: 'crop', cropped: null, previewBlob: null, isPreviewing: false })
  },

  editPage: async (pageId, screen = 'crop') => {
    const page = selectCurrentDocument(get())?.pages.find((p) => p.id === pageId)
    if (!page || get().isProcessing) return
    set({ isProcessing: true })
    try {
      const { width, height } = sourceSize(await blobToImage(page.originalBlob))
      clearToastTimer()
      get().clearPending()
      set({
        editingPageId: pageId,
        pendingCapture: {
          blob: page.originalBlob,
          imageUrl: URL.createObjectURL(page.originalBlob),
          width,
          height,
          corners: page.corners.length === 4 ? page.corners : defaultCorners(width, height),
          mode: page.mode,
        },
        workingFilter: { ...DEFAULT_FILTER, ...page.filter },
        error: null,
        isProcessing: false,
        ...(screen === 'crop' ? { step: 'crop' as const } : {}),
      })
      if (screen === 'enhance') await get().confirmCrop()
    } catch {
      set({ isProcessing: false })
      get().setError({
        message: ERROR_MESSAGES.EDIT_FAILED,
        retry: () => {
          void get().editPage(pageId, screen)
        },
      })
    }
  },

  addCaptures: async (captures) => {
    const doc = selectCurrentDocument(get())
    if (!doc || captures.length === 0) return
    await enqueueCaptures(captures.map((capture) => ({ doc, capture })))
  },

  retryFailedCaptures: async () => {
    const jobs = failedJobs
    failedJobs = []
    set({ captureFailure: null })
    await enqueueCaptures(jobs)
  },

  discardFailedCaptures: () => {
    failedJobs = []
    set({ captureFailure: null })
  },

  importFiles: async (files, mode = 'document') => {
    if (files.length === 0 || get().isImporting) return
    let doc = selectCurrentDocument(get())
    if (!doc) {
      doc = createEmptyDocument()
      const [first] = files
      if (isPdf(first)) {
        doc.name = first.name.replace(/\.pdf$/i, '').slice(0, MAX_NAME_LENGTH) || doc.name
      }
      set({ draftDocument: doc, currentDocumentId: doc.id })
    }
    get().showPages()
    set({ isImporting: true })
    get().setError(null)

    const target = doc
    const problems: string[] = []
    for (const file of files) {
      try {
        for await (const image of readImportFile(file)) {
          const captures = await capturesFromImport(image, mode)
          // Waiting for each page keeps a long PDF from piling up in memory.
          await enqueueCaptures(captures.map((capture) => ({ doc: target, capture })))
        }
      } catch (err) {
        const { code, message } = normalizeError(err, 'IMPORT_FAILED')
        problems.push(
          code === 'IMPORT_FAILED' && message === ERROR_MESSAGES.IMPORT_FAILED
            ? `Could not import “${file.name}”.`
            : message,
        )
      }
    }
    set({ isImporting: false })
    if (problems.length > 0) {
      get().setError({ message: [...new Set(problems)].join(' '), critical: true })
    }
  },

  openMarkup: async (pageId) => {
    const page = findPage(pageId)?.page
    if (!page || get().isProcessing) return
    set({ isProcessing: true })
    try {
      const cropped = await perspectiveCorrect(page.originalBlob, await pageCorners(page))
      const base = await renderPage(
        cropped,
        { ...page.filter, rotation: 0 },
        { maxSide: PREVIEW_MAX_SIDE },
      )
      set({
        markup: { pageId, base, strokes: page.strokes, rotation: page.filter.rotation },
        step: 'markup',
        isProcessing: false,
      })
    } catch {
      set({ isProcessing: false })
      get().setError({
        message: ERROR_MESSAGES.EDIT_FAILED,
        retry: () => {
          void get().openMarkup(pageId)
        },
      })
    }
  },

  saveMarkup: async (strokes) => {
    const { markup, isProcessing } = get()
    if (!markup || isProcessing) return
    set({ isProcessing: true })
    get().setError(null)
    try {
      await rebuildPage(markup.pageId, () => ({ strokes }))
      set({ isProcessing: false })
      get().reviewPage(markup.pageId)
    } catch (err) {
      set({ isProcessing: false })
      get().setError(
        persistFailureError(err, () => {
          void get().saveMarkup(strokes)
        }),
      )
    }
  },

  rotatePages: (pageIds) =>
    rebuildPages(pageIds, 'Rotating', ({ filter }) => ({
      filter: { ...filter, rotation: (filter.rotation + 90) % 360 },
    })),

  filterPages: (pageIds, mode) =>
    rebuildPages(pageIds, 'Applying filter', ({ filter }) => ({ filter: { ...filter, mode } })),

  recognizePages: async (pageIds, { language, force = false, onProgress, signal } = {}) => {
    const chosen = language ?? get().settings.ocrLanguage
    for (const [i, id] of pageIds.entries()) {
      signal?.throwIfAborted()
      onProgress?.(i + 1, pageIds.length)
      const page = findPage(id)?.page
      if (page && (force || !page.text)) await readPage(id, chosen)
    }
    signal?.throwIfAborted()
    return pageIds.flatMap((id) => findPage(id)?.page ?? [])
  },

  setPendingCapture: (capture) => {
    clearToastTimer()
    const previousUrl = get().pendingCapture?.imageUrl
    if (previousUrl && previousUrl !== capture.imageUrl) URL.revokeObjectURL(previousUrl)
    set({
      pendingCapture: capture,
      workingFilter: defaultFilterFor(capture.mode),
      step: 'crop',
      error: null,
    })
  },

  updateCorners: (corners) => {
    const { pendingCapture } = get()
    if (!pendingCapture) return
    set({ pendingCapture: { ...pendingCapture, corners } })
  },

  confirmCrop: async () => {
    const { pendingCapture } = get()
    if (!pendingCapture) return

    set({ isProcessing: true })
    get().setError(null)
    try {
      const cropped = await perspectiveCorrect(pendingCapture.blob, pendingCapture.corners)
      set({
        cropped,
        previewBlob: null,
        step: 'enhance',
        isProcessing: false,
      })
    } catch (err) {
      const { message } = normalizeError(err, 'CROP_FAILED')
      set({ isProcessing: false })
      get().setError({
        message,
        retry: () => {
          void get().confirmCrop()
        },
      })
    }
  },

  setFilter: (filter) => {
    set((state) => ({
      workingFilter: { ...state.workingFilter, ...filter },
    }))
  },

  applyEnhancement: async () => {
    const { cropped, workingFilter } = get()
    if (!cropped) return

    const requestId = ++enhanceRequestId
    // Superseded by a newer run, or the user has moved on to another capture.
    const isStale = () => requestId !== enhanceRequestId || get().cropped !== cropped

    set({ isPreviewing: true })
    get().setError(null)
    try {
      const canvas = await renderPage(cropped, workingFilter, {
        strokes: workingStrokes(get()),
        maxSide: PREVIEW_MAX_SIDE,
      })
      const previewBlob = await canvasToBlob(canvas, 'image/jpeg', PREVIEW_JPEG_QUALITY)
      if (isStale()) return
      set({ previewBlob, isPreviewing: false })
    } catch (err) {
      if (isStale()) return
      const { message } = normalizeError(err, 'FILTER_FAILED')
      set({ isPreviewing: false })
      get().setError({
        message,
        retry: () => {
          void get().applyEnhancement()
        },
      })
    }
  },

  savePage: async () => {
    const state = get()
    const { cropped, workingFilter, pendingCapture, editingPageId, isProcessing } = state
    if (!cropped || !pendingCapture || !state.currentDocumentId || isProcessing) return

    const existing = selectCurrentDocument(state)
    if (!existing) {
      get().setError({ message: 'This scan is no longer available. Start a new scan.' })
      return
    }
    const previous = editingPageId ? existing.pages.find((p) => p.id === editingPageId) : undefined

    set({ isProcessing: true })
    get().setError(null)
    let thumbnailUrl: string | null = null
    try {
      const strokes = workingStrokes(state)
      const images = await renderFinal(cropped, workingFilter, strokes)
      thumbnailUrl = images.thumbnailUrl

      const page: Page = {
        id: previous?.id ?? createId(),
        originalBlob: pendingCapture.blob,
        corners: pendingCapture.corners,
        filter: { ...workingFilter },
        strokes,
        mode: pendingCapture.mode,
        text: null,
        createdAt: previous?.createdAt ?? Date.now(),
        ...images,
      }
      await exclusive(async () => {
        // Read fresh: other pages may have been added while this one rendered.
        const latest = selectCurrentDocument(get()) ?? existing
        const updated: ScanDocument = previous
          ? withPage(latest, page)
          : { ...latest, pages: [...latest.pages, page], updatedAt: Date.now() }
        await saveDocument(updated, { replacePageIds: previous ? [previous.id] : [] })
        commitDocument(updated)
      })

      const captureUrl = pendingCapture.imageUrl
      set({
        ...EMPTY_WORKSPACE,
        step: previous ? 'review' : 'pages',
        reviewPageId: previous?.id ?? null,
        workingFilter: { ...DEFAULT_FILTER },
        isProcessing: false,
      })

      if (captureUrl) URL.revokeObjectURL(captureUrl)
      if (previous?.thumbnailUrl) URL.revokeObjectURL(previous.thumbnailUrl)
      void requestPersistentStorage()
      queueForReading([page.id])
    } catch (err) {
      if (thumbnailUrl) URL.revokeObjectURL(thumbnailUrl)
      set({ isProcessing: false })
      get().setError(
        persistFailureError(err, () => {
          void get().savePage()
        }),
      )
    }
  },

  deletePages: async (pageIds) => {
    const { currentDocumentId } = get()
    if (!currentDocumentId) return

    await exclusive(async () => {
      const previousDoc = findDocument(currentDocumentId)
      if (!previousDoc) return
      const removed = previousDoc.pages.flatMap((page, index) =>
        pageIds.includes(page.id) ? [{ page, index }] : [],
      )
      if (removed.length === 0) return

      const updatedDoc: ScanDocument = {
        ...previousDoc,
        pages: previousDoc.pages.filter((p) => !pageIds.includes(p.id)),
        updatedAt: Date.now(),
      }

      set((s) => ({ documents: replaceDocument(s.documents, updatedDoc) }))
      get().setError(null)
      try {
        // Delete blobs first: a failure here leaves persistence untouched, and a
        // metadata failure afterwards can be healed by re-saving the old doc.
        for (const { page } of removed) await deletePageBlobs(page.id)
        await saveDocumentMetadata(updatedDoc)
      } catch (err) {
        // Best-effort compensating write so the in-memory rollback below matches
        // IndexedDB (re-puts blobs if they were deleted, restores old metadata).
        try {
          await saveDocument(previousDoc)
        } catch {
          // Persistence is down (e.g. quota) — the error toast covers it.
        }
        set((s) => ({ documents: replaceDocument(s.documents, previousDoc) }))
        get().setError(
          persistFailureError(err, () => {
            void get().deletePages(pageIds)
          }),
        )
        return
      }

      // The pages' blobs stay in memory, so Undo can write them back.
      for (const { page } of removed) {
        if (page.thumbnailUrl) URL.revokeObjectURL(page.thumbnailUrl)
      }
      get().setError({
        message: pagesDeletedMessage(removed.length),
        tone: 'info',
        actionLabel: 'Undo',
        retry: () => {
          void get().restorePages(currentDocumentId, removed)
        },
      })
    })
  },

  restorePages: async (documentId, removed) => {
    const restored = await Promise.all(
      removed.map(async ({ page, index }) => {
        const source = page.processedBlob
        const thumbnailBlob =
          page.thumbnailBlob ?? (source ? await createThumbnail(source).catch(() => null) : null)
        const thumbnailUrl = thumbnailBlob ? URL.createObjectURL(thumbnailBlob) : null
        return { page: { ...page, thumbnailBlob, thumbnailUrl }, index }
      }),
    )

    await exclusive(async () => {
      const latest = findDocument(documentId)
      const missing = restored.filter(({ page }) => !latest?.pages.some((p) => p.id === page.id))
      const release = () => {
        for (const { page } of missing) {
          if (page.thumbnailUrl) URL.revokeObjectURL(page.thumbnailUrl)
        }
      }
      if (!latest) {
        release()
        return
      }
      // Lowest index first, so each page lands where it was.
      const pages = [...latest.pages]
      for (const { page, index } of missing) pages.splice(Math.min(index, pages.length), 0, page)
      const updated: ScanDocument = { ...latest, pages, updatedAt: Date.now() }

      set((s) => ({ documents: replaceDocument(s.documents, updated) }))
      try {
        await saveDocument(updated)
      } catch (err) {
        release()
        set((s) => ({ documents: replaceDocument(s.documents, latest) }))
        get().setError(
          persistFailureError(err, () => {
            void get().restorePages(documentId, removed)
          }),
        )
      }
    })
  },

  reorderPages: async (fromIndex, toIndex) => {
    const { currentDocumentId } = get()
    if (!currentDocumentId || fromIndex === toIndex) return

    await exclusive(async () => {
      const previous = findDocument(currentDocumentId)
      if (!previous?.pages[fromIndex]) return
      const pages = [...previous.pages]
      const [moved] = pages.splice(fromIndex, 1)
      pages.splice(toIndex, 0, moved)
      const updated: ScanDocument = { ...previous, pages, updatedAt: Date.now() }

      set((s) => ({ documents: replaceDocument(s.documents, updated) }))
      get().setError(null)
      try {
        await saveDocumentMetadata(updated)
      } catch (err) {
        set((s) => ({ documents: replaceDocument(s.documents, previous) }))
        get().setError(
          persistFailureError(err, () => {
            void get().reorderPages(fromIndex, toIndex)
          }),
        )
      }
    })
  },

  renameDocument: async (id, rawName) => {
    const name = rawName.trim().slice(0, MAX_NAME_LENGTH)
    if (!name) return

    const { draftDocument } = get()
    if (draftDocument?.id === id) {
      set({ draftDocument: { ...draftDocument, name } })
      return
    }
    await exclusive(async () => {
      const doc = findDocument(id)
      if (!doc || doc.name === name) return

      const renamed: ScanDocument = { ...doc, name, updatedAt: Date.now() }
      set((s) => ({ documents: replaceDocument(s.documents, renamed) }))
      try {
        await saveDocumentMetadata(renamed)
      } catch (err) {
        set((s) => ({ documents: replaceDocument(s.documents, doc) }))
        get().setError(
          persistFailureError(err, () => {
            void get().renameDocument(id, name)
          }),
        )
      }
    })
  },

  copyDocuments: async (ids, name) => {
    const pages = ids.flatMap((id) => findDocument(id)?.pages ?? [])
    if (pages.length === 0) return
    const copy: ScanDocument = {
      ...createEmptyDocument(),
      name: name.trim().slice(0, MAX_NAME_LENGTH),
      pages: pages.map((page) => ({
        ...page,
        id: createId(),
        thumbnailUrl: page.thumbnailBlob ? URL.createObjectURL(page.thumbnailBlob) : null,
      })),
    }
    try {
      await exclusive(() => saveDocument(copy))
      commitDocument(copy)
    } catch (err) {
      revokeThumbnails(copy)
      get().setError(
        persistFailureError(err, () => {
          void get().copyDocuments(ids, name)
        }),
      )
    }
  },

  clearPending: () => {
    const { pendingCapture } = get()
    if (pendingCapture?.imageUrl) URL.revokeObjectURL(pendingCapture.imageUrl)
    set({
      pendingCapture: null,
      cropped: null,
      previewBlob: null,
      isPreviewing: false,
      markup: null,
      workingFilter: { ...DEFAULT_FILTER },
    })
  },
}))

/** Applies a change to saved pages one by one, showing progress. */
async function rebuildPages(
  pageIds: string[],
  label: string,
  change: Parameters<typeof rebuildPage>[1],
): Promise<void> {
  const { setState, getState } = useScannerStore
  if (getState().bulk || pageIds.length === 0) return
  getState().setError(null)
  for (const [i, id] of pageIds.entries()) {
    setState({ bulk: { label, current: i + 1, total: pageIds.length } })
    try {
      await rebuildPage(id, change)
    } catch (err) {
      setState({ bulk: null })
      // Only the pages not done yet: rotating twice would undo the first ones.
      getState().setError(
        persistFailureError(err, () => {
          void rebuildPages(pageIds.slice(i), label, change)
        }),
      )
      return
    }
  }
  setState({ bulk: null })
}

// Background reading waits while the user is busy; pick it up when they aren't.
useScannerStore.subscribe((state, previous) => {
  if (
    state.step !== previous.step ||
    state.processingCount !== previous.processingCount ||
    state.isImporting !== previous.isImporting ||
    state.bulk !== previous.bulk ||
    state.settings !== previous.settings
  ) {
    void readInBackground()
  }
})

/**
 * Pages saved before thumbnails were stored only have their full-size image.
 * Give each a small thumbnail once, in the background, and store it so later
 * launches don't decode every page.
 */
async function backfillThumbnails(): Promise<void> {
  const pageExists = (pageId: string) =>
    useScannerStore.getState().documents.some((d) => d.pages.some((p) => p.id === pageId))

  const missing = useScannerStore
    .getState()
    .documents.flatMap((d) => d.pages)
    .flatMap((p) =>
      !p.thumbnailBlob && p.processedBlob ? [{ id: p.id, source: p.processedBlob }] : [],
    )

  for (const { id, source } of missing) {
    try {
      if (!pageExists(id)) continue
      const thumbnailBlob = await createThumbnail(source)
      if (!pageExists(id)) continue
      await saveThumbnail(id, thumbnailBlob)
      await exclusive(async () => {
        const found = findPage(id)
        if (!found || found.page.thumbnailUrl) return
        const thumbnailUrl = URL.createObjectURL(thumbnailBlob)
        commitDocument({
          ...found.doc,
          pages: found.doc.pages.map((p) =>
            p.id === id ? { ...p, thumbnailBlob, thumbnailUrl } : p,
          ),
        })
      })
    } catch {
      // Keep the placeholder; the next launch tries again.
    }
  }
}

export async function removeDocument(id: string): Promise<void> {
  try {
    await exclusive(async () => {
      await deleteDocument(id)
      removedDocumentIds.add(id)
      const doc = findDocument(id)
      if (doc) revokeThumbnails(doc)
      useScannerStore.setState((state) => ({
        documents: state.documents.filter((d) => d.id !== id),
        currentDocumentId: state.currentDocumentId === id ? null : state.currentDocumentId,
        step: state.currentDocumentId === id ? 'home' : state.step,
      }))
    })
  } catch (err) {
    useScannerStore.getState().setError(
      persistFailureError(err, () => {
        void removeDocument(id)
      }),
    )
  }
}
