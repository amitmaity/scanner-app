import { useEffect, useRef, useState } from 'react'
import { normalizeError } from '../lib/errors'
import { buildText, downloadFiles, joinPageText, sanitizeFilename } from '../lib/export'
import { OCR_LANGUAGES } from '../lib/ocr'
import type { OcrLanguage } from '../lib/settings'
import type { RecognizeOptions } from '../state/store'
import type { Page } from '../types'
import { Modal } from './Modal'

interface TextDialogProps {
  pages: Page[]
  documentName: string
  language: OcrLanguage
  onLanguageChange: (language: OcrLanguage) => void
  onRecognize: (pageIds: string[], options?: RecognizeOptions) => Promise<Page[]>
  onClose: () => void
}

/** Shows the text on one or more pages, reading any that haven't been read yet. */
export function TextDialog({
  pages,
  documentName,
  language,
  onLanguageChange,
  onRecognize,
  onClose,
}: TextDialogProps) {
  const [read, setRead] = useState<Page[] | null>(() => (pages.every((p) => p.text) ? pages : null))
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [copied, setCopied] = useState(false)
  /** Bumped per run, so a run for the previous language can't show its result. */
  const runRef = useRef(0)

  const recognize = async (options: RecognizeOptions) => {
    const run = ++runRef.current
    setRead(null)
    setError(null)
    setCopied(false)
    try {
      const result = await onRecognize(
        pages.map((p) => p.id),
        {
          ...options,
          onProgress: (current, total) => run === runRef.current && setProgress({ current, total }),
        },
      )
      if (run === runRef.current) setRead(result)
    } catch (err) {
      if (run === runRef.current) setError(normalizeError(err, 'OCR_FAILED').message)
    }
  }

  const recognizeRef = useRef(recognize)
  const startedRef = useRef(false)
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    if (!read) void recognizeRef.current({})
  }, [read])

  const text = read ? joinPageText(read) : ''
  const isEmpty = read !== null && read.every((p) => !p.text?.text)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setError('Could not copy. Select the text and copy it yourself.')
    }
  }

  return (
    <Modal
      title="Text"
      subtitle={pages.length > 1 ? `${pages.length} pages` : undefined}
      onClose={onClose}
    >
      <label className="form-label form-label-inline">
        Language
        <select
          className="form-input"
          value={language}
          onChange={(e) => {
            const chosen = e.target.value as OcrLanguage
            onLanguageChange(chosen)
            void recognize({ language: chosen, force: true })
          }}
        >
          {OCR_LANGUAGES.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>

      {error && (
        <p className="error-banner" role="alert">
          {error}
          {!read && (
            <button type="button" className="btn btn-ghost" onClick={() => void recognize({})}>
              Try again
            </button>
          )}
        </p>
      )}
      {!read && !error && (
        <div className="text-loading" role="status">
          <div className="spinner" />
          <span>
            {progress && progress.total > 1
              ? `Reading page ${progress.current} of ${progress.total}…`
              : 'Reading text…'}
          </span>
        </div>
      )}
      {isEmpty && <p className="modal-subtitle">No text found.</p>}
      {read && !isEmpty && (
        <textarea className="text-result" readOnly value={text} aria-label="Recognised text" />
      )}

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!read || isEmpty}
          onClick={() =>
            read && void downloadFiles([buildText(read, sanitizeFilename(documentName) || 'scan')])
          }
        >
          Download
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!read || isEmpty}
          onClick={() => void copy()}
        >
          {copied ? 'Copied' : 'Copy text'}
        </button>
      </div>
    </Modal>
  )
}
