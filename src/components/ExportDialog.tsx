import { useMemo, useRef, useState } from 'react'
import { normalizeError } from '../lib/errors'
import {
  buildImages,
  buildPdf,
  buildText,
  canShareFormat,
  downloadFiles,
  exportFailureError,
  sanitizeFilename,
  shareFiles,
  type ExportFile,
  type ExportFormat,
  type ImageExportResult,
} from '../lib/export'
import type { PageSize, PdfQuality, Settings } from '../lib/settings'
import type { RecognizeOptions } from '../state/store'
import type { Page } from '../types'
import { Modal } from './Modal'

interface ExportDialogProps {
  pages: Page[]
  documentName: string
  settings: Settings
  onSettingsChange: (settings: Partial<Settings>) => void
  /** Reads the text on pages that haven't been read yet, and returns all of them. */
  onRecognize: (pageIds: string[], options?: RecognizeOptions) => Promise<Page[]>
  onClose: () => void
}

type Delivery = 'share' | 'download'

const FORMATS: { id: ExportFormat; label: string }[] = [
  { id: 'pdf', label: 'PDF (multi-page)' },
  { id: 'jpeg', label: 'JPEG images' },
  { id: 'png', label: 'PNG images' },
  { id: 'txt', label: 'Text only' },
]

const PAGE_SIZES: { id: PageSize; label: string }[] = [
  { id: 'a4', label: 'A4' },
  { id: 'letter', label: 'Letter' },
  { id: 'legal', label: 'Legal' },
  { id: 'fit', label: 'Fit to scan' },
]

const QUALITIES: { id: PdfQuality; label: string }[] = [
  { id: 'best', label: 'Best quality' },
  { id: 'balanced', label: 'Smaller file' },
  { id: 'small', label: 'Smallest file' },
]

/** navigator.share rejects with DOMExceptions, which aren't `instanceof Error` everywhere. */
function errorName(err: unknown): string {
  return typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : ''
}

export function ExportDialog({
  pages,
  documentName,
  settings,
  onSettingsChange,
  onRecognize,
  onClose,
}: ExportDialogProps) {
  const [filename, setFilename] = useState(() => sanitizeFilename(documentName) || 'scan')
  const [format, setFormat] = useState<ExportFormat>('pdf')
  const [busy, setBusy] = useState<Delivery | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  /** Something worth knowing about an export that worked. */
  const [notice, setNotice] = useState<string | null>(null)
  /** Files built for sharing after the tap that started it expired. */
  const [readyToShare, setReadyToShare] = useState<ExportFile[] | null>(null)
  /** Set while text is being read, the one stage long enough to need a way out. */
  const [isReading, setIsReading] = useState(false)
  const readingRef = useRef<AbortController | null>(null)
  const canShare = useMemo(() => canShareFormat(format), [format])

  const build = async (): Promise<ImageExportResult & { notice?: string }> => {
    const baseName = sanitizeFilename(filename) || 'scan'
    const report = (verb: string) => (current: number, total: number) =>
      setProgress(`${verb} page ${current} of ${total}…`)
    const readText = async () => {
      const reading = new AbortController()
      readingRef.current = reading
      setIsReading(true)
      try {
        return await onRecognize(
          pages.map((p) => p.id),
          { onProgress: report('Reading'), signal: reading.signal },
        )
      } finally {
        setIsReading(false)
      }
    }

    switch (format) {
      case 'txt':
        return { files: [buildText(await readText(), baseName)], failedPages: [] }
      case 'pdf': {
        const { pageSize, pdfQuality: quality, searchablePdf } = settings
        let source = pages
        let searchable = searchablePdf
        if (searchable) {
          try {
            source = await readText()
          } catch (err) {
            if (errorName(err) === 'AbortError') throw err
            // The scan itself matters more than being able to search it.
            searchable = false
          }
        }
        const file = await buildPdf(
          source,
          baseName,
          { pageSize, quality, searchable },
          report('Preparing'),
        )
        return {
          files: [file],
          failedPages: [],
          notice:
            searchablePdf && !searchable
              ? 'Exported, but the text couldn’t be read, so this PDF isn’t searchable. Try again when you’re online.'
              : undefined,
        }
      }
      default:
        return buildImages(pages, format, baseName, report('Preparing'))
    }
  }

  const finish = () => {
    setBusy(null)
    setProgress(null)
  }

  const handleExport = async (delivery: Delivery) => {
    setBusy(delivery)
    setError(null)
    setProgress(null)
    setNotice(null)
    setReadyToShare(null)
    try {
      const { files, failedPages, notice: message } = await build()
      if (files.length > 0) {
        if (delivery === 'share') {
          try {
            await shareFiles(files, documentName)
          } catch (err) {
            if (errorName(err) === 'AbortError') {
              // The user closed the share sheet; let them pick again.
              finish()
              return
            }
            if (errorName(err) === 'NotAllowedError') {
              // Preparing took longer than the browser keeps the tap's
              // permission to share. Ask for one more tap.
              setReadyToShare(files)
              setNotice(message ?? null)
              finish()
              return
            }
            throw err
          }
        } else {
          await downloadFiles(files)
        }
      }
      if (failedPages.length > 0) throw exportFailureError(failedPages)
      if (message) {
        setNotice(message)
        finish()
        return
      }
      onClose()
    } catch (err) {
      const isCancelled = errorName(err) === 'AbortError'
      if (!isCancelled) setError(normalizeError(err, 'EXPORT_FAILED').message)
      finish()
    }
  }

  const handleShareReady = async () => {
    if (!readyToShare) return
    try {
      await shareFiles(readyToShare, documentName)
      onClose()
    } catch (err) {
      if (errorName(err) !== 'AbortError') setError(normalizeError(err, 'EXPORT_FAILED').message)
    }
  }

  const progressLabel = progress ?? 'Preparing…'
  const isBusy = busy !== null

  return (
    <Modal
      title="Export scan"
      subtitle={`${pages.length} page${pages.length !== 1 ? 's' : ''}`}
      onClose={onClose}
      locked={isBusy}
    >
      <label className="form-label">
        Filename
        <input
          type="text"
          value={filename}
          onChange={(e) => setFilename(e.target.value)}
          className="form-input"
          disabled={isBusy}
        />
      </label>

      <div className="export-formats" role="radiogroup" aria-label="Format">
        {FORMATS.map(({ id, label }) => (
          <label key={id} className="radio-label">
            <input
              type="radio"
              name="format"
              value={id}
              checked={format === id}
              onChange={() => {
                setFormat(id)
                setNotice(null)
                setReadyToShare(null)
              }}
              disabled={isBusy}
            />
            {label}
          </label>
        ))}
      </div>

      {format === 'pdf' && (
        <div className="pdf-options">
          <label className="form-label">
            Page size
            <select
              className="form-input"
              value={settings.pageSize}
              disabled={isBusy}
              onChange={(e) => onSettingsChange({ pageSize: e.target.value as PageSize })}
            >
              {PAGE_SIZES.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="form-label">
            File size
            <select
              className="form-input"
              value={settings.pdfQuality}
              disabled={isBusy}
              onChange={(e) => onSettingsChange({ pdfQuality: e.target.value as PdfQuality })}
            >
              {QUALITIES.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="setting">
            <span>Searchable text</span>
            <input
              type="checkbox"
              className="switch"
              checked={settings.searchablePdf}
              disabled={isBusy}
              onChange={(e) => onSettingsChange({ searchablePdf: e.target.checked })}
            />
          </label>
        </div>
      )}

      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}

      {readyToShare ? (
        <div className="modal-actions">
          <span className="modal-note" role="status">
            Your file is ready.
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void handleShareReady()}>
            Share now
          </button>
        </div>
      ) : (
        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={isReading ? () => readingRef.current?.abort() : onClose}
            disabled={isBusy && !isReading}
          >
            Cancel
          </button>
          <button
            type="button"
            className={canShare ? 'btn btn-secondary' : 'btn btn-primary'}
            onClick={() => void handleExport('download')}
            disabled={isBusy || !filename.trim()}
          >
            {busy === 'download' ? progressLabel : 'Download'}
          </button>
          {canShare && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleExport('share')}
              disabled={isBusy || !filename.trim()}
            >
              {busy === 'share' ? progressLabel : 'Share'}
            </button>
          )}
        </div>
      )}
    </Modal>
  )
}
