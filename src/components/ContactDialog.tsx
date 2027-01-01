import { useEffect, useRef, useState } from 'react'
import { buildVCard, parseContact, type Contact } from '../lib/contact'
import { normalizeError } from '../lib/errors'
import { canShareContact, downloadFiles, sanitizeFilename, shareFiles } from '../lib/export'
import type { RecognizeOptions } from '../state/store'
import type { Page } from '../types'
import { Modal } from './Modal'

interface ContactDialogProps {
  page: Page
  onRecognize: (pageIds: string[], options?: RecognizeOptions) => Promise<Page[]>
  onClose: () => void
}

const FIELDS: { key: keyof Contact; label: string; type?: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'title', label: 'Job title' },
  { key: 'company', label: 'Company' },
  { key: 'phone', label: 'Phone', type: 'tel' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'website', label: 'Website', type: 'url' },
  { key: 'address', label: 'Address' },
]

/** Reads a business card into editable fields and saves them as a contact file. */
export function ContactDialog({ page, onRecognize, onClose }: ContactDialogProps) {
  const [contact, setContact] = useState<Contact | null>(() =>
    page.text ? parseContact(page.text.text) : null,
  )
  const [error, setError] = useState<string | null>(null)

  const read = async () => {
    setError(null)
    try {
      const [result] = await onRecognize([page.id])
      setContact(parseContact(result?.text?.text ?? ''))
    } catch (err) {
      setError(normalizeError(err, 'OCR_FAILED').message)
      setContact(parseContact(''))
    }
  }

  const readRef = useRef(read)
  const startedRef = useRef(false)
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    if (!contact) void readRef.current()
  }, [contact])

  const save = async (delivery: 'share' | 'download') => {
    if (!contact) return
    const name = `${sanitizeFilename(contact.name || contact.company) || 'contact'}.vcf`
    const files = [{ blob: buildVCard(contact), name }]
    try {
      if (delivery === 'share') await shareFiles(files, contact.name || contact.company)
      else await downloadFiles(files)
      onClose()
    } catch (err) {
      const dismissed = err instanceof DOMException && err.name === 'AbortError'
      if (!dismissed) setError(normalizeError(err, 'EXPORT_FAILED').message)
    }
  }

  const isEmpty = !contact || Object.values(contact).every((value) => !value.trim())
  const canShare = canShareContact()

  return (
    <Modal title="Save contact" subtitle="Check the details before saving." onClose={onClose}>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {contact ? (
        <div className="contact-fields">
          {FIELDS.map(({ key, label, type = 'text' }) => (
            <label key={key} className="form-label">
              {label}
              <input
                type={type}
                className="form-input"
                value={contact[key]}
                onChange={(e) => setContact({ ...contact, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="text-loading" role="status">
          <div className="spinner" />
          <span>Reading card…</span>
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={canShare ? 'btn btn-secondary' : 'btn btn-primary'}
          disabled={isEmpty}
          onClick={() => void save('download')}
        >
          Download contact
        </button>
        {canShare && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={isEmpty}
            onClick={() => void save('share')}
          >
            Add to contacts
          </button>
        )}
      </div>
    </Modal>
  )
}
