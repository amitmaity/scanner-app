import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ERROR_MESSAGES } from '../lib/errors'
import { DEFAULT_SETTINGS } from '../lib/settings'
import { makeDoc, makePage, makeText } from '../test/fixtures'
import { DEFAULT_FILTER, type CaptureInput, type Stroke } from '../types'

vi.mock('../lib/storage', () => ({
  loadDocuments: vi.fn(),
  saveDocument: vi.fn(),
  saveDocumentMetadata: vi.fn(),
  saveThumbnail: vi.fn(),
  deleteDocument: vi.fn(),
  deletePageBlobs: vi.fn(),
  requestPersistentStorage: vi.fn(),
}))

vi.mock('../lib/filters', () => ({
  PREVIEW_MAX_SIDE: 1600,
  renderPage: vi.fn(),
  createThumbnail: vi.fn(),
}))

vi.mock('../lib/perspective', () => ({
  perspectiveCorrect: vi.fn(),
}))

vi.mock('../lib/cv/client', () => ({
  loadOpenCV: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../lib/ocr', () => ({ recognizeText: vi.fn() }))

vi.mock('../lib/captures', () => ({ capturesFromImport: vi.fn() }))

vi.mock('../lib/importFiles', () => ({
  isPdf: (file: File) => file.name.endsWith('.pdf'),
  readImportFile: vi.fn(),
}))

vi.mock('../lib/image', () => ({
  canvasToBlob: vi.fn(),
  blobToImage: vi.fn(),
  sourceSize: (img: { naturalWidth: number; naturalHeight: number }) => ({
    width: img.naturalWidth,
    height: img.naturalHeight,
  }),
}))

import {
  deleteDocument,
  deletePageBlobs,
  loadDocuments,
  requestPersistentStorage,
  saveDocument,
  saveDocumentMetadata,
  saveThumbnail,
} from '../lib/storage'
import { createThumbnail, renderPage } from '../lib/filters'
import { loadOpenCV } from '../lib/cv/client'
import { blobToImage, canvasToBlob } from '../lib/image'
import { perspectiveCorrect } from '../lib/perspective'
import { capturesFromImport } from '../lib/captures'
import { readImportFile } from '../lib/importFiles'
import { recognizeText } from '../lib/ocr'
import { pagesDeletedMessage, removeDocument, useScannerStore } from './store'

function makeCapture(imageUrl = 'blob:capture') {
  return {
    blob: new Blob(['raw']),
    imageUrl,
    width: 10,
    height: 10,
    corners: [],
    mode: 'document' as const,
  }
}

const CORNERS = [
  { x: 1, y: 1 },
  { x: 9, y: 1 },
  { x: 9, y: 9 },
  { x: 1, y: 9 },
]

function makeInput(content = 'photo'): CaptureInput {
  return {
    blob: new Blob([content]),
    corners: CORNERS,
    mode: 'document',
    filter: { ...DEFAULT_FILTER },
  }
}

const STROKE: Stroke = { tool: 'pen', color: '#000', size: 0.01, points: [{ x: 0.5, y: 0.5 }] }

function fakeCanvas(): HTMLCanvasElement {
  return document.createElement('canvas')
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function resetStore(partial: Partial<ReturnType<typeof useScannerStore.getState>> = {}) {
  useScannerStore.setState({
    step: 'home',
    documents: [],
    draftDocument: null,
    currentDocumentId: null,
    pendingCapture: null,
    editingPageId: null,
    cropped: null,
    previewBlob: null,
    workingFilter: { ...DEFAULT_FILTER },
    isProcessing: false,
    isPreviewing: false,
    error: null,
    opencvStatus: 'idle',
    // Off unless a test is about it, so pages don't change on their own.
    settings: { ...DEFAULT_SETTINGS, autoOcr: false },
    reviewPageId: null,
    markup: null,
    processingCount: 0,
    isImporting: false,
    captureFailure: null,
    bulk: null,
    ...partial,
  })
}

const state = () => useScannerStore.getState()

describe('scanner store', () => {
  beforeEach(() => {
    vi.mocked(loadDocuments).mockReset()
    vi.mocked(saveDocumentMetadata).mockReset().mockResolvedValue()
    vi.mocked(saveDocument).mockReset().mockResolvedValue()
    vi.mocked(saveThumbnail).mockReset().mockResolvedValue()
    vi.mocked(deleteDocument).mockReset().mockResolvedValue()
    vi.mocked(deletePageBlobs).mockReset().mockResolvedValue()
    vi.mocked(requestPersistentStorage).mockReset().mockResolvedValue()
    vi.mocked(loadOpenCV).mockReset().mockResolvedValue(undefined)
    vi.mocked(renderPage).mockReset().mockResolvedValue(fakeCanvas())
    vi.mocked(canvasToBlob)
      .mockReset()
      .mockResolvedValue(new Blob(['encoded']))
    vi.mocked(createThumbnail)
      .mockReset()
      .mockResolvedValue(new Blob(['thumb']))
    vi.mocked(blobToImage).mockReset()
    vi.mocked(perspectiveCorrect).mockReset().mockResolvedValue(fakeCanvas())
    vi.mocked(recognizeText).mockReset().mockResolvedValue(makeText('Hello'))
    vi.mocked(capturesFromImport)
      .mockReset()
      .mockImplementation(async () => [makeInput()])
    vi.mocked(readImportFile).mockReset()
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:new')
    resetStore()
  })

  describe('persistence failures', () => {
    it('rolls back deletePages and restores IndexedDB when metadata save fails', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
      vi.mocked(saveDocumentMetadata).mockRejectedValue(new Error('idb fail'))

      await state().deletePages(['p1'])

      expect(state().documents[0].pages).toHaveLength(1)
      expect(state().error?.message).toBe(ERROR_MESSAGES.PERSIST_FAILED)
      expect(state().error?.retry).toBeTypeOf('function')
      expect(deletePageBlobs).toHaveBeenCalledWith('p1')
      // Compensating write heals the blob deletion so UI and IndexedDB match.
      expect(saveDocument).toHaveBeenCalledWith(doc)
    })

    it('rolls back deletePages when blob deletion fails', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
      vi.mocked(deletePageBlobs).mockRejectedValue(new Error('idb fail'))

      await state().deletePages(['p1'])

      expect(state().documents[0].pages).toHaveLength(1)
      expect(state().error?.retry).toBeTypeOf('function')
      expect(saveDocumentMetadata).not.toHaveBeenCalled()
    })

    it('rolls back reorderPages when persistence fails', async () => {
      const doc = makeDoc([makePage('p1'), makePage('p2')])
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
      vi.mocked(saveDocumentMetadata).mockRejectedValue(new Error('idb fail'))

      await state().reorderPages(0, 1)

      expect(state().documents[0].pages.map((p) => p.id)).toEqual(['p1', 'p2'])
      expect(state().error?.retry).toBeTypeOf('function')
    })

    it('does not remove a document when IndexedDB delete fails', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc] })
      vi.mocked(deleteDocument).mockRejectedValue(new Error('idb fail'))

      await removeDocument(doc.id)

      expect(state().documents).toHaveLength(1)
      expect(state().error?.message).toBe(ERROR_MESSAGES.PERSIST_FAILED)
    })

    it('marks quota errors critical and omits retry', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc], currentDocumentId: doc.id })
      const quota = Object.assign(new Error('quota'), { name: 'QuotaExceededError' })
      vi.mocked(saveDocumentMetadata).mockRejectedValue(quota)

      await state().deletePages(['p1'])

      expect(state().error?.message).toBe(ERROR_MESSAGES.STORAGE_QUOTA)
      expect(state().error?.retry).toBeUndefined()
      expect(state().error?.critical).toBe(true)
    })
  })

  describe('OpenCV preload', () => {
    it('clears only its own toast when a retried preloadOpenCV succeeds', async () => {
      vi.mocked(loadOpenCV).mockRejectedValueOnce(new Error('offline'))

      await state().preloadOpenCV()
      expect(state().opencvStatus).toBe('error')
      expect(state().error?.source).toBe('opencv')

      await state().preloadOpenCV()
      expect(state().opencvStatus).toBe('ready')
      expect(state().error).toBeNull()
    })

    it('keeps unrelated errors when preloadOpenCV succeeds', async () => {
      state().setError({ message: 'Storage is full', critical: true })

      await state().preloadOpenCV()

      expect(state().opencvStatus).toBe('ready')
      expect(state().error?.message).toBe('Storage is full')
    })
  })

  describe('hydrate', () => {
    it('warns when saved pages cannot be restored', async () => {
      vi.mocked(loadDocuments).mockResolvedValue({ documents: [makeDoc([])], skippedPages: 2 })

      await state().hydrate()

      expect(state().error?.message).toBe('2 saved pages could not be restored.')
    })

    it('keeps documents saved while hydrate was still loading', async () => {
      const load = deferred<Awaited<ReturnType<typeof loadDocuments>>>()
      vi.mocked(loadDocuments).mockReturnValue(load.promise)
      const saved = makeDoc(undefined, 'saved-old')
      const addedDuringLoad = makeDoc(undefined, 'added-now')

      const hydrating = state().hydrate()
      useScannerStore.setState({ documents: [addedDuringLoad] })
      load.resolve({ documents: [saved, { ...addedDuringLoad }], skippedPages: 0 })
      await hydrating

      expect(state().documents.map((d) => d.id)).toEqual(['added-now', 'saved-old'])
      // The in-memory copy wins; the duplicate's thumbnail URL is released.
      expect(state().documents[0]).toBe(addedDuringLoad)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:p1')
    })

    it('generates and stores thumbnails for pages saved without one', async () => {
      const legacy = makePage('old', { thumbnailBlob: null, thumbnailUrl: null })
      vi.mocked(loadDocuments).mockResolvedValue({
        documents: [makeDoc([legacy])],
        skippedPages: 0,
      })
      const thumb = new Blob(['small'])
      vi.mocked(createThumbnail).mockResolvedValue(thumb)

      await state().hydrate()
      await vi.waitFor(() => expect(state().documents[0].pages[0].thumbnailUrl).toBe('blob:new'))

      expect(createThumbnail).toHaveBeenCalledWith(legacy.processedBlob)
      expect(saveThumbnail).toHaveBeenCalledWith('old', thumb)
      expect(state().documents[0].pages[0].thumbnailBlob).toBe(thumb)
    })
  })

  describe('new scans', () => {
    it('keeps a new scan off the home list until its first page is saved', async () => {
      state().newDocument()
      const { draftDocument, currentDocumentId } = state()
      expect(state().documents).toHaveLength(0)
      expect(draftDocument?.id).toBe(currentDocumentId)

      state().setPendingCapture(makeCapture())
      useScannerStore.setState({ cropped: fakeCanvas() })
      await state().savePage()

      expect(state().draftDocument).toBeNull()
      expect(state().documents).toHaveLength(1)
      expect(state().documents[0].id).toBe(currentDocumentId)
      expect(state().documents[0].pages).toHaveLength(1)
      expect(saveDocument).toHaveBeenCalledWith(state().documents[0], { replacePageIds: [] })
      expect(requestPersistentStorage).toHaveBeenCalled()
    })

    it('discards an empty new scan when going home', () => {
      state().newDocument()
      state().goHome()

      expect(state().documents).toHaveLength(0)
      expect(state().draftDocument).toBeNull()
      expect(state().currentDocumentId).toBeNull()
      expect(state().step).toBe('home')
    })
  })

  describe('saving pages', () => {
    it('renders the saved page once at full size, separately from the preview', async () => {
      const doc = makeDoc([])
      const cropped = fakeCanvas()
      const full = fakeCanvas()
      vi.mocked(renderPage).mockResolvedValue(full)
      resetStore({
        documents: [doc],
        currentDocumentId: doc.id,
        step: 'enhance',
        pendingCapture: makeCapture(),
        cropped,
        workingFilter: { ...DEFAULT_FILTER, mode: 'grayscale' },
      })

      await state().savePage()

      expect(renderPage).toHaveBeenCalledWith(
        cropped,
        { ...DEFAULT_FILTER, mode: 'grayscale' },
        { strokes: [] },
      )
      expect(createThumbnail).toHaveBeenCalledWith(full)
      const page = state().documents[0].pages[0]
      expect(page.filter.mode).toBe('grayscale')
      expect(page.thumbnailBlob).toBeInstanceOf(Blob)
      expect(state().step).toBe('pages')
      expect(state().cropped).toBeNull()
    })

    it('ignores a second save while one is in progress', async () => {
      const doc = makeDoc([])
      const render = deferred<HTMLCanvasElement>()
      vi.mocked(renderPage).mockReturnValueOnce(render.promise)
      resetStore({
        documents: [doc],
        currentDocumentId: doc.id,
        pendingCapture: makeCapture(),
        cropped: fakeCanvas(),
      })

      const first = state().savePage()
      await state().savePage()
      render.resolve(fakeCanvas())
      await first

      expect(saveDocument).toHaveBeenCalledTimes(1)
      expect(state().documents[0].pages).toHaveLength(1)
    })
  })

  describe('editing a page', () => {
    it('opens a saved page in the crop editor with its corners and filter', async () => {
      const corners = [
        { x: 1, y: 1 },
        { x: 9, y: 1 },
        { x: 9, y: 9 },
        { x: 1, y: 9 },
      ]
      const page = makePage('p1', { corners, filter: { ...DEFAULT_FILTER, mode: 'blackwhite' } })
      const doc = makeDoc([page])
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
      vi.mocked(blobToImage).mockResolvedValue({
        naturalWidth: 10,
        naturalHeight: 10,
      } as HTMLImageElement)

      await state().editPage('p1')

      expect(state().step).toBe('crop')
      expect(state().editingPageId).toBe('p1')
      expect(state().pendingCapture?.blob).toBe(page.originalBlob)
      expect(state().pendingCapture?.corners).toEqual(corners)
      expect(state().workingFilter.mode).toBe('blackwhite')
    })

    it('replaces the edited page in place and rewrites its blobs', async () => {
      const doc = makeDoc([makePage('p1'), makePage('p2', { thumbnailUrl: 'blob:old-p2' })])
      resetStore({
        documents: [doc],
        currentDocumentId: doc.id,
        step: 'enhance',
        editingPageId: 'p2',
        pendingCapture: makeCapture(),
        cropped: fakeCanvas(),
        workingFilter: { ...DEFAULT_FILTER, rotation: 90 },
      })

      await state().savePage()

      const pages = state().documents[0].pages
      expect(pages.map((p) => p.id)).toEqual(['p1', 'p2'])
      expect(pages[1].filter.rotation).toBe(90)
      expect(saveDocument).toHaveBeenCalledWith(state().documents[0], { replacePageIds: ['p2'] })
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old-p2')
      expect(state().editingPageId).toBeNull()
    })

    it('forgets the page being edited when the user goes back to the page list', () => {
      resetStore({ step: 'capture', editingPageId: 'p1', currentDocumentId: 'd1' })

      state().showPages()

      expect(state().editingPageId).toBeNull()
      expect(state().step).toBe('pages')
    })
  })

  describe('undo delete', () => {
    it('offers Undo after deleting a page and restores it in place', async () => {
      const doc = makeDoc([makePage('p1'), makePage('p2'), makePage('p3')])
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })

      await state().deletePages(['p2'])
      expect(state().documents[0].pages.map((p) => p.id)).toEqual(['p1', 'p3'])
      expect(state().error).toMatchObject({
        message: pagesDeletedMessage(1),
        tone: 'info',
        actionLabel: 'Undo',
      })

      state().error?.retry?.()
      await vi.waitFor(() => expect(saveDocument).toHaveBeenCalled())

      expect(state().documents[0].pages.map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
      expect(state().documents[0].pages[1].thumbnailUrl).toBe('blob:new')
    })

    it('auto-dismisses the undo notice', async () => {
      vi.useFakeTimers()
      try {
        const doc = makeDoc()
        resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
        await state().deletePages(['p1'])
        expect(state().error?.actionLabel).toBe('Undo')

        await vi.advanceTimersByTimeAsync(6000)
        expect(state().error).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('renaming', () => {
    it('renames a document and saves it', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc] })

      await state().renameDocument(doc.id, '  Receipts  ')

      expect(state().documents[0].name).toBe('Receipts')
      expect(saveDocumentMetadata).toHaveBeenCalledWith(
        expect.objectContaining({ id: doc.id, name: 'Receipts' }),
      )
    })

    it('restores the old name when saving fails', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc] })
      vi.mocked(saveDocumentMetadata).mockRejectedValue(new Error('idb fail'))

      await state().renameDocument(doc.id, 'Receipts')

      expect(state().documents[0].name).toBe('Scan')
      expect(state().error?.retry).toBeTypeOf('function')
    })

    it('ignores blank names', async () => {
      const doc = makeDoc()
      resetStore({ documents: [doc] })

      await state().renameDocument(doc.id, '   ')

      expect(state().documents[0].name).toBe('Scan')
      expect(saveDocumentMetadata).not.toHaveBeenCalled()
    })
  })

  describe('enhance preview', () => {
    it('ignores an older preview that finishes after a newer one starts', async () => {
      const cropped = fakeCanvas()
      resetStore({ step: 'enhance', cropped })
      const first = deferred<HTMLCanvasElement>()
      const second = deferred<HTMLCanvasElement>()
      vi.mocked(renderPage).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const stale = new Blob(['stale'])
      const latest = new Blob(['latest'])
      vi.mocked(canvasToBlob).mockResolvedValueOnce(stale).mockResolvedValueOnce(latest)

      const firstRun = state().applyEnhancement()
      state().setFilter({ brightness: 40 })
      const secondRun = state().applyEnhancement()

      first.resolve(fakeCanvas())
      await firstRun
      // The newer run is still busy: the preview must not show the stale result.
      expect(state().isPreviewing).toBe(true)
      expect(state().previewBlob).toBeNull()

      second.resolve(fakeCanvas())
      await secondRun
      expect(state().previewBlob).toBe(latest)
      expect(state().isPreviewing).toBe(false)
    })

    it('renders the preview at reduced size', async () => {
      const cropped = fakeCanvas()
      resetStore({ step: 'enhance', cropped })

      await state().applyEnhancement()

      expect(renderPage).toHaveBeenCalledWith(cropped, DEFAULT_FILTER, {
        strokes: [],
        maxSide: 1600,
      })
    })

    it('drops a preview that lands after the user retakes', async () => {
      resetStore({ step: 'enhance', cropped: fakeCanvas(), pendingCapture: makeCapture() })
      const run = deferred<HTMLCanvasElement>()
      vi.mocked(renderPage).mockReturnValueOnce(run.promise)

      const pending = state().applyEnhancement()
      state().retake()
      run.resolve(fakeCanvas())
      await pending

      expect(state().previewBlob).toBeNull()
    })
  })

  describe('navigation', () => {
    it('releases the capture and clears crop state on retake', () => {
      resetStore({
        step: 'enhance',
        pendingCapture: makeCapture('blob:old-capture'),
        cropped: fakeCanvas(),
        previewBlob: new Blob(['preview']),
        workingFilter: { ...DEFAULT_FILTER, rotation: 90 },
      })

      state().retake()

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old-capture')
      expect(state().step).toBe('capture')
      expect(state().pendingCapture).toBeNull()
      expect(state().cropped).toBeNull()
      expect(state().previewBlob).toBeNull()
      expect(state().workingFilter).toEqual(DEFAULT_FILTER)
    })

    it('goes back to the crop keeping the capture and filter', () => {
      const capture = makeCapture()
      resetStore({
        step: 'enhance',
        pendingCapture: capture,
        cropped: fakeCanvas(),
        previewBlob: new Blob(['preview']),
        workingFilter: { ...DEFAULT_FILTER, mode: 'grayscale' },
      })

      state().backToCrop()

      expect(state().step).toBe('crop')
      expect(state().pendingCapture).toBe(capture)
      expect(state().cropped).toBeNull()
      expect(state().workingFilter.mode).toBe('grayscale')
    })

    it('releases the previous capture URL when a new capture replaces it', () => {
      resetStore({ pendingCapture: makeCapture('blob:first') })

      state().setPendingCapture(makeCapture('blob:second'))

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first')
      expect(state().pendingCapture?.imageUrl).toBe('blob:second')
    })

    it('releases thumbnails when a document is deleted', async () => {
      const doc = makeDoc([makePage('p1'), makePage('p2')])
      resetStore({ documents: [doc] })

      await removeDocument(doc.id)

      expect(state().documents).toHaveLength(0)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:p1')
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:p2')
    })
  })

  describe('scanning several pages', () => {
    it('adds photos in the order they were taken, though later ones finish first', async () => {
      state().newDocument()
      const slow = deferred<HTMLCanvasElement>()
      vi.mocked(perspectiveCorrect)
        .mockReturnValueOnce(slow.promise)
        .mockResolvedValue(fakeCanvas())
      const [first, second] = [makeInput('1'), makeInput('2')]

      const one = state().addCaptures([first])
      const two = state().addCaptures([second])
      expect(state().processingCount).toBe(2)
      slow.resolve(fakeCanvas())
      await Promise.all([one, two])

      expect(state().processingCount).toBe(0)
      expect(state().documents).toHaveLength(1)
      expect(state().documents[0].pages.map((p) => p.originalBlob)).toEqual([
        first.blob,
        second.blob,
      ])
      // Scanning goes on: the camera stays open.
      expect(state().step).toBe('capture')
    })

    it('keeps both changes when a page is deleted while another is being saved', async () => {
      const doc = makeDoc([makePage('p1'), makePage('p2')], 'busy')
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
      const saving = deferred<void>()
      vi.mocked(saveDocument).mockReturnValueOnce(saving.promise)

      const adding = state().addCaptures([makeInput()])
      await vi.waitFor(() => expect(saveDocument).toHaveBeenCalled())
      const deleting = state().deletePages(['p1'])
      saving.resolve()
      await Promise.all([adding, deleting])

      const saved = vi.mocked(saveDocumentMetadata).mock.lastCall?.[0]
      expect(state().documents[0].pages).toHaveLength(2)
      expect(state().documents[0].pages[0].id).toBe('p2')
      expect(saved?.pages.map((p) => p.id)).toEqual(state().documents[0].pages.map((p) => p.id))
    })

    it('saves photos still being processed after the user goes home', async () => {
      state().newDocument()
      const adding = state().addCaptures([makeInput()])
      state().goHome()
      await adding

      expect(state().documents).toHaveLength(1)
      expect(state().documents[0].pages).toHaveLength(1)
    })

    it('drops photos for a scan deleted in the meantime', async () => {
      const doc = makeDoc([makePage('p1')], 'doomed')
      resetStore({ documents: [doc], currentDocumentId: doc.id })
      const crop = deferred<HTMLCanvasElement>()
      vi.mocked(perspectiveCorrect).mockReturnValueOnce(crop.promise)

      const adding = state().addCaptures([makeInput()])
      await removeDocument(doc.id)
      crop.resolve(fakeCanvas())
      await adding

      expect(state().documents).toHaveLength(0)
      expect(saveDocument).not.toHaveBeenCalled()
      expect(state().captureFailure).toBeNull()
    })

    it('holds on to photos that could not be saved until they are', async () => {
      state().newDocument()
      vi.mocked(saveDocument).mockRejectedValueOnce(new Error('idb fail'))

      await state().addCaptures([makeInput('1'), makeInput('2')])
      expect(state().captureFailure).toMatchObject({ count: 1 })
      expect(state().documents[0].pages).toHaveLength(1)

      // Unrelated messages come and go without losing it.
      state().setError(null)
      expect(state().captureFailure).not.toBeNull()

      await state().retryFailedCaptures()
      expect(state().captureFailure).toBeNull()
      expect(state().documents[0].pages).toHaveLength(2)
    })
  })

  describe('importing files', () => {
    async function* images(count: number) {
      for (let i = 0; i < count; i++) {
        yield {
          blob: new Blob(['i']),
          canvas: fakeCanvas(),
          width: 1,
          height: 1,
          kind: 'pdf' as const,
        }
      }
    }

    it('starts a scan named after an imported PDF, with a page for each of its pages', async () => {
      vi.mocked(readImportFile).mockReturnValue(images(3))

      await state().importFiles([new File(['x'], 'Lease.pdf')])

      expect(state().documents[0].name).toBe('Lease')
      expect(state().documents[0].pages).toHaveLength(3)
      expect(state().step).toBe('pages')
      expect(state().isImporting).toBe(false)
    })

    it('imports what it can and names the file that failed', async () => {
      vi.mocked(readImportFile)
        .mockImplementationOnce(() => {
          throw new Error('corrupt')
        })
        .mockReturnValueOnce(images(1))

      await state().importFiles([new File(['x'], 'bad.jpg'), new File(['y'], 'good.jpg')])

      expect(state().documents[0].pages).toHaveLength(1)
      expect(state().error?.message).toBe('Could not import “bad.jpg”.')
    })
  })

  describe('changing saved pages', () => {
    function openPages(...pages: Parameters<typeof makePage>[]) {
      const doc = makeDoc(pages.map((args) => makePage(...args)))
      resetStore({ documents: [doc], currentDocumentId: doc.id, step: 'pages' })
    }

    it('rotates from the original photo and forgets the old text', async () => {
      openPages(['p1', { corners: CORNERS, strokes: [STROKE], text: makeText('Old') }], ['p2'])
      const { originalBlob } = state().documents[0].pages[0]

      await state().rotatePages(['p1'])

      const page = state().documents[0].pages[0]
      expect(perspectiveCorrect).toHaveBeenCalledWith(originalBlob, CORNERS)
      expect(page.filter.rotation).toBe(90)
      expect(page.strokes).toEqual([STROKE])
      expect(page.text).toBeNull()
      expect(saveDocument).toHaveBeenCalledWith(expect.anything(), { replacePageIds: ['p1'] })
      expect(state().bulk).toBeNull()
    })

    it('retries only the pages a failed bulk change had not reached', async () => {
      openPages(['p1', { corners: CORNERS }], ['p2', { corners: CORNERS }])
      vi.mocked(saveDocument).mockResolvedValueOnce().mockRejectedValueOnce(new Error('idb fail'))

      await state().rotatePages(['p1', 'p2'])
      state().error?.retry?.()
      await vi.waitFor(() =>
        expect(state().documents[0].pages.map((p) => p.filter.rotation)).toEqual([90, 90]),
      )
    })

    it('applies one filter to several pages, keeping their other settings', async () => {
      openPages(
        ['p1', { corners: CORNERS, filter: { ...DEFAULT_FILTER, brightness: 20 } }],
        ['p2', { corners: CORNERS }],
      )

      await state().filterPages(['p1', 'p2'], 'blackwhite')

      expect(state().documents[0].pages.map((p) => p.filter)).toEqual([
        { ...DEFAULT_FILTER, brightness: 20, mode: 'blackwhite' },
        { ...DEFAULT_FILTER, mode: 'blackwhite' },
      ])
    })

    it('opens a page for markup without its strokes or rotation, and saves new strokes', async () => {
      openPages([
        'p1',
        { corners: CORNERS, strokes: [STROKE], filter: { ...DEFAULT_FILTER, rotation: 90 } },
      ])

      await state().openMarkup('p1')
      expect(state().step).toBe('markup')
      expect(state().markup).toMatchObject({ pageId: 'p1', strokes: [STROKE], rotation: 90 })
      expect(renderPage).toHaveBeenCalledWith(
        expect.anything(),
        { ...DEFAULT_FILTER, rotation: 0 },
        { maxSide: 1600 },
      )

      const strokes = [STROKE, { ...STROKE, color: '#f00' }]
      await state().saveMarkup(strokes)
      expect(state().documents[0].pages[0].strokes).toBe(strokes)
      expect(state().step).toBe('review')
      expect(state().reviewPageId).toBe('p1')
    })

    it('goes back to the page when an edit or retake is cancelled', () => {
      openPages(['p1'])
      state().retakePage('p1')
      expect(state().step).toBe('capture')

      state().cancelEdit()

      expect(state().step).toBe('review')
      expect(state().reviewPageId).toBe('p1')
      expect(state().editingPageId).toBeNull()
    })

    it('drops markup when the photo is retaken, but keeps it when only re-cropped', async () => {
      openPages(['p1', { corners: CORNERS, strokes: [STROKE] }])
      const { originalBlob } = state().documents[0].pages[0]
      const edit = { editingPageId: 'p1', cropped: fakeCanvas(), step: 'enhance' as const }

      useScannerStore.setState({
        ...edit,
        pendingCapture: { ...makeCapture(), blob: originalBlob, corners: CORNERS },
      })
      await state().savePage()
      expect(state().documents[0].pages[0].strokes).toEqual([STROKE])

      useScannerStore.setState({
        ...edit,
        pendingCapture: { ...makeCapture(), corners: CORNERS },
      })
      await state().savePage()
      expect(state().documents[0].pages[0].strokes).toEqual([])
    })

    it('deletes several pages and puts each back where it was', async () => {
      openPages(['p1'], ['p2'], ['p3'], ['p4'])

      await state().deletePages(['p1', 'p3'])
      expect(state().error?.message).toBe('2 pages deleted.')
      state().error?.retry?.()

      await vi.waitFor(() =>
        expect(state().documents[0].pages.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']),
      )
    })
  })

  describe('reading text', () => {
    it('reads only pages without text, unless told to start over', async () => {
      const doc = makeDoc([makePage('p1', { text: makeText('Known') }), makePage('p2')])
      resetStore({ documents: [doc], currentDocumentId: doc.id })

      const pages = await state().recognizePages(['p1', 'p2'])
      expect(pages.map((p) => p.text?.text)).toEqual(['Known', 'Hello'])
      expect(recognizeText).toHaveBeenCalledTimes(1)
      expect(saveDocumentMetadata).toHaveBeenCalled()

      await state().recognizePages(['p1'], { force: true, language: 'fra' })
      expect(recognizeText).toHaveBeenLastCalledWith(expect.anything(), 'fra')
    })

    it('joins a read of the same page that is already under way', async () => {
      const doc = makeDoc([makePage('p1')])
      resetStore({ documents: [doc], currentDocumentId: doc.id })

      await Promise.all([state().recognizePages(['p1']), state().recognizePages(['p1'])])

      expect(recognizeText).toHaveBeenCalledTimes(1)
      expect(state().documents[0].pages[0].text?.text).toBe('Hello')
    })

    it('stops between pages when cancelled', async () => {
      const doc = makeDoc([makePage('p1'), makePage('p2')])
      resetStore({ documents: [doc], currentDocumentId: doc.id })
      const controller = new AbortController()
      vi.mocked(recognizeText).mockImplementationOnce(async () => {
        controller.abort()
        return makeText('First')
      })

      await expect(
        state().recognizePages(['p1', 'p2'], { signal: controller.signal }),
      ).rejects.toMatchObject({ name: 'AbortError' })

      expect(recognizeText).toHaveBeenCalledTimes(1)
      // What was read is kept.
      expect(state().documents[0].pages[0].text?.text).toBe('First')
    })

    it('discards text of a page that changed while it was read', async () => {
      const doc = makeDoc([makePage('p1', { corners: CORNERS })])
      resetStore({ documents: [doc], currentDocumentId: doc.id })
      const reading = deferred<ReturnType<typeof makeText>>()
      vi.mocked(recognizeText).mockReturnValueOnce(reading.promise)

      const run = state().recognizePages(['p1'])
      await state().rotatePages(['p1'])
      reading.resolve(makeText('Sideways'))
      await run

      expect(state().documents[0].pages[0].text).toBeNull()
    })

    it('reads new pages in the background, but not while the camera is open', async () => {
      state().newDocument()
      state().updateSettings({ autoOcr: true })
      await state().addCaptures([makeInput()])
      expect(recognizeText).not.toHaveBeenCalled()

      state().showPages()

      await vi.waitFor(() => expect(state().documents[0].pages[0].text?.text).toBe('Hello'))
    })

    it('stays quiet when background reading fails', async () => {
      vi.mocked(recognizeText).mockRejectedValue(new Error('offline'))
      state().newDocument()
      state().updateSettings({ autoOcr: true })
      await state().addCaptures([makeInput()])
      state().showPages()

      await vi.waitFor(() => expect(recognizeText).toHaveBeenCalledTimes(1))
      expect(state().error).toBeNull()
    })
  })

  describe('copying scans', () => {
    it('combines scans in the chosen order without touching the originals', async () => {
      const a = makeDoc([makePage('a1')], 'a')
      const b = makeDoc([makePage('b1'), makePage('b2')], 'b')
      resetStore({ documents: [a, b] })

      await state().copyDocuments(['b', 'a'], 'Everything')

      const [combined, ...originals] = state().documents
      expect(originals).toEqual([a, b])
      expect(combined.name).toBe('Everything')
      expect(combined.pages.map((p) => p.originalBlob)).toEqual(
        [...b.pages, ...a.pages].map((p) => p.originalBlob),
      )
      const ids = state().documents.flatMap((d) => d.pages.map((p) => p.id))
      expect(new Set(ids).size).toBe(ids.length)
    })
  })
})
