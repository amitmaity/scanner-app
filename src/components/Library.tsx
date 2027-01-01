import { useMemo, useRef, useState, type ReactNode } from 'react'
import { filterLibrary, type LibraryEntry } from '../lib/library'
import { IMPORT_ACCEPT } from '../lib/importFiles'
import type { SortOrder } from '../lib/settings'
import type { ScanDocument } from '../types'
import { Icon, type IconName } from './Icon'
import { Modal } from './Modal'

interface LibraryProps {
  documents: ScanDocument[]
  sortOrder: SortOrder
  processingCount: number
  onSortChange: (order: SortOrder) => void
  onNewScan: () => void
  onImport: (files: File[]) => void
  onOpen: (id: string) => void
  onRename: (id: string, name: string) => void
  onExport: (id: string) => void
  onDuplicate: (doc: ScanDocument) => void
  onCombine: (docs: ScanDocument[]) => void
  onDelete: (ids: string[]) => void
  maxNameLength: number
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function ScanThumbnail({ doc }: { doc: ScanDocument }): ReactNode {
  const url = doc.pages[0]?.thumbnailUrl
  return url ? (
    <img src={url} alt="" className="scan-thumb" decoding="async" />
  ) : (
    <span className="scan-thumb" />
  )
}

export function Library({
  documents,
  sortOrder,
  processingCount,
  onSortChange,
  onNewScan,
  onImport,
  onOpen,
  onRename,
  onExport,
  onDuplicate,
  onCombine,
  onDelete,
  maxNameLength,
}: LibraryProps) {
  const [search, setSearch] = useState('')
  /** Ids in the order they were picked, which is the order they're combined in. */
  const [selection, setSelection] = useState<string[] | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const entries = useMemo(
    () => filterLibrary(documents, search, sortOrder),
    [documents, search, sortOrder],
  )
  const menuDoc = documents.find((d) => d.id === menuFor)
  const selected = (selection ?? []).flatMap((id) => documents.find((d) => d.id === id) ?? [])

  const toggle = (id: string) =>
    setSelection((current) =>
      current?.includes(id) ? current.filter((s) => s !== id) : [...(current ?? []), id],
    )

  const renderEntry = ({ doc, excerpt, pageNumber }: LibraryEntry) => {
    const position = selection?.indexOf(doc.id) ?? -1
    return (
      <li key={doc.id} className={`scan-item ${position >= 0 ? 'selected' : ''}`}>
        <button
          type="button"
          className="scan-item-main"
          onClick={() => (selection ? toggle(doc.id) : onOpen(doc.id))}
          aria-pressed={selection ? position >= 0 : undefined}
        >
          <ScanThumbnail doc={doc} />
          <span className="scan-text">
            <span className="scan-name">{doc.name}</span>
            <span className="scan-meta">
              {plural(doc.pages.length, 'page')} · {new Date(doc.updatedAt).toLocaleDateString()}
            </span>
            {excerpt && (
              <span className="scan-excerpt">
                Page {pageNumber}: {excerpt}
              </span>
            )}
          </span>
        </button>
        {selection ? (
          <span className="scan-check">{position >= 0 && position + 1}</span>
        ) : (
          <button
            type="button"
            className="btn btn-icon btn-clear"
            onClick={() => setMenuFor(doc.id)}
            aria-label={`Options for ${doc.name}`}
            aria-haspopup="dialog"
          >
            <Icon name="more" />
          </button>
        )}
      </li>
    )
  }

  const menuItems: {
    icon: IconName
    label: string
    run: (doc: ScanDocument) => void
    danger?: boolean
  }[] = [
    { icon: 'rename', label: 'Rename', run: ({ id, name }) => setRenaming({ id, name }) },
    { icon: 'export', label: 'Export or share', run: ({ id }) => onExport(id) },
    { icon: 'copy', label: 'Duplicate', run: onDuplicate },
    { icon: 'delete', label: 'Delete', run: ({ id }) => onDelete([id]), danger: true },
  ]

  return (
    <main className="home-screen">
      <section className="home-actions">
        <button type="button" className="btn btn-primary btn-large" onClick={onNewScan}>
          <Icon name="camera" />
          New scan
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-large"
          onClick={() => fileInputRef.current?.click()}
        >
          <Icon name="import" />
          Import
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={IMPORT_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            onImport(files)
          }}
        />
      </section>

      {processingCount > 0 && (
        <p className="pages-status" role="status">
          <span className="spinner spinner-small" />
          Processing {plural(processingCount, 'page')}…
        </p>
      )}

      {documents.length === 0 ? (
        processingCount === 0 && (
          <div className="home-empty">
            <h2>No scans yet</h2>
            <p>
              Scan paper, whiteboards, books or cards, or import photos and PDFs. Everything stays
              on this device.
            </p>
          </div>
        )
      ) : (
        <section className="recent-scans" aria-label="Your scans">
          <div className="library-bar">
            <label className="search-field">
              <Icon name="search" size={18} />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search names and text"
                aria-label="Search scans"
              />
            </label>
          </div>
          <div className="library-bar">
            {selection ? (
              <span role="status">{selected.length} selected</span>
            ) : (
              <select
                className="sort-select"
                value={sortOrder}
                aria-label="Sort by"
                onChange={(e) => onSortChange(e.target.value as SortOrder)}
              >
                <option value="recent">Most recent</option>
                <option value="name">Name</option>
              </select>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSelection(selection ? null : [])}
            >
              {selection ? 'Cancel' : 'Select'}
            </button>
          </div>

          {entries.length === 0 ? (
            <p className="home-empty">No scans match “{search.trim()}”.</p>
          ) : (
            <ul className="scan-list">{entries.map(renderEntry)}</ul>
          )}
        </section>
      )}

      {selection && (
        <div className="tool-row library-tools" role="toolbar" aria-label="Selected scans">
          <button
            type="button"
            className="tool"
            disabled={selected.length < 2}
            onClick={() => {
              onCombine(selected)
              setSelection(null)
            }}
          >
            <Icon name="combine" />
            Combine
          </button>
          <button
            type="button"
            className="tool danger"
            disabled={selected.length === 0}
            onClick={() => {
              onDelete(selected.map((d) => d.id))
              setSelection(null)
            }}
          >
            <Icon name="delete" />
            Delete
          </button>
        </div>
      )}

      {menuDoc && (
        <Modal
          title={menuDoc.name}
          subtitle={plural(menuDoc.pages.length, 'page')}
          onClose={() => setMenuFor(null)}
        >
          <div className="menu-list">
            {menuItems.map(({ icon, label, run, danger }) => (
              <button
                key={label}
                type="button"
                className={`menu-item ${danger ? 'danger' : ''}`}
                onClick={() => {
                  setMenuFor(null)
                  run(menuDoc)
                }}
              >
                <Icon name={icon} />
                {label}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {renaming && (
        <Modal title="Rename scan" onClose={() => setRenaming(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onRename(renaming.id, renaming.name)
              setRenaming(null)
            }}
          >
            <label className="form-label">
              Name
              <input
                className="form-input"
                value={renaming.name}
                maxLength={maxNameLength}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setRenaming(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={!renaming.name.trim()}>
                Rename
              </button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  )
}
