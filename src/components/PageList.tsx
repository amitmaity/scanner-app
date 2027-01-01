import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { FilterMode, Page } from '../types'
import { FILTER_MODES } from './filterModes'
import { Icon } from './Icon'

interface PageListProps {
  pages: Page[]
  /** Photos still being turned into pages. */
  processingCount: number
  isImporting: boolean
  /** A bulk change is running, so pages can't be changed. */
  isBusy: boolean
  /** Ids of the selected pages, or null when not selecting. */
  selection: ReadonlySet<string> | null
  onSelectionChange: (selection: ReadonlySet<string> | null) => void
  onAddPage: () => void
  onOpenPage: (pageId: string) => void
  onMovePage: (from: number, to: number) => void
  onDeletePages: (pageIds: string[]) => void
  onRotatePages: (pageIds: string[]) => void
  onFilterPages: (pageIds: string[], mode: FilterMode) => void
  onShowText: (pageIds: string[]) => void
  onExport: (pageIds: string[]) => void
}

interface Drag {
  from: number
  to: number
}

export function PageList({
  pages,
  processingCount,
  isImporting,
  isBusy,
  selection,
  onSelectionChange,
  onAddPage,
  onOpenPage,
  onMovePage,
  onDeletePages,
  onRotatePages,
  onFilterPages,
  onShowText,
  onExport,
}: PageListProps) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const isWorking = processingCount > 0 || isImporting

  const status = isWorking && (
    <p className="pages-status" role="status">
      <span className="spinner spinner-small" />
      {isImporting
        ? 'Importing…'
        : `Processing ${processingCount} page${processingCount === 1 ? '' : 's'}…`}
    </p>
  )

  if (pages.length === 0) {
    return (
      <div className="pages-empty">
        {status || (
          <>
            <p>No pages yet. Capture your first document.</p>
            <button type="button" className="btn btn-primary" onClick={onAddPage}>
              Scan page
            </button>
          </>
        )}
      </div>
    )
  }

  const selectedIds = selection ? pages.filter((p) => selection.has(p.id)).map((p) => p.id) : []
  const allSelected = selectedIds.length === pages.length

  const toggle = (id: string) => {
    const next = new Set(selection)
    if (!next.delete(id)) next.add(id)
    onSelectionChange(next)
  }

  /** The card under the pointer, by position in the list. */
  const cardAt = (x: number, y: number): number | null => {
    const cards = [...(gridRef.current?.children ?? [])]
    const index = cards.findIndex((card) => {
      const box = card.getBoundingClientRect()
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    })
    return index >= 0 ? index : null
  }

  const startDrag = (from: number) => (e: PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ from, to: from })
  }
  const moveDrag = (e: PointerEvent) => {
    if (!drag) return
    const to = cardAt(e.clientX, e.clientY)
    if (to !== null && to !== drag.to) setDrag({ ...drag, to })
  }
  const endDrag = () => {
    if (drag && drag.from !== drag.to) onMovePage(drag.from, drag.to)
    setDrag(null)
  }
  const moveWithKeys = (index: number) => (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const to = index + step
    if (step === 0 || to < 0 || to >= pages.length) return
    e.preventDefault()
    onMovePage(index, to)
  }

  return (
    <div className="pages-screen">
      {status}
      {selection && (
        <div className="selection-bar">
          <span role="status">{selectedIds.length} selected</span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => onSelectionChange(new Set(allSelected ? [] : pages.map((p) => p.id)))}
          >
            {allSelected ? 'Clear' : 'Select all'}
          </button>
        </div>
      )}

      <div className="pages-grid" ref={gridRef}>
        {pages.map((page, index) => {
          const number = index + 1
          const isSelected = selection?.has(page.id) ?? false
          const classes = [
            'page-card',
            isSelected && 'selected',
            drag?.from === index && 'dragging',
            drag && drag.to === index && drag.from !== index
              ? drag.to < drag.from
                ? 'drop-before'
                : 'drop-after'
              : '',
          ]
          return (
            <div key={page.id} className={classes.filter(Boolean).join(' ')}>
              <button
                type="button"
                className="page-thumb-button"
                onClick={() => (selection ? toggle(page.id) : onOpenPage(page.id))}
                aria-label={selection ? `Select page ${number}` : `Open page ${number}`}
                aria-pressed={selection ? isSelected : undefined}
              >
                {page.thumbnailUrl ? (
                  <img src={page.thumbnailUrl} alt="" className="page-thumb" decoding="async" />
                ) : (
                  <span className="page-thumb placeholder">Page {number}</span>
                )}
                {selection && (
                  <span className="page-check">
                    {isSelected && <Icon name="check" size={16} />}
                  </span>
                )}
              </button>
              <div className="page-card-actions">
                <span className="page-number">{number}</span>
                {!selection && pages.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-icon btn-clear page-drag"
                    disabled={isBusy}
                    onPointerDown={startDrag(index)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={moveWithKeys(index)}
                    aria-label={`Move page ${number}. Drag, or use the left and right arrow keys`}
                  >
                    <Icon name="drag" size={18} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {selection ? (
        <div className="tool-row" role="toolbar" aria-label="Selected pages">
          <button
            type="button"
            className="tool"
            disabled={selectedIds.length === 0 || isBusy}
            onClick={() => onRotatePages(selectedIds)}
          >
            <Icon name="rotate" />
            Rotate
          </button>
          <label className={`tool ${selectedIds.length === 0 || isBusy ? 'disabled' : ''}`}>
            <Icon name="filter" />
            Filter
            <select
              className="tool-select"
              value=""
              aria-label="Filter for selected pages"
              disabled={selectedIds.length === 0 || isBusy}
              onChange={(e) => onFilterPages(selectedIds, e.target.value as FilterMode)}
            >
              <option value="" disabled>
                Choose a filter
              </option>
              {FILTER_MODES.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="tool"
            disabled={selectedIds.length === 0}
            onClick={() => onShowText(selectedIds)}
          >
            <Icon name="text" />
            Text
          </button>
          <button
            type="button"
            className="tool"
            disabled={selectedIds.length === 0}
            onClick={() => onExport(selectedIds)}
          >
            <Icon name="export" />
            Export
          </button>
          <button
            type="button"
            className="tool danger"
            disabled={selectedIds.length === 0 || isBusy}
            onClick={() => {
              onDeletePages(selectedIds)
              onSelectionChange(null)
            }}
          >
            <Icon name="delete" />
            Delete
          </button>
        </div>
      ) : (
        <div className="pages-footer">
          <button type="button" className="btn btn-secondary" onClick={onAddPage}>
            <Icon name="camera" size={20} />
            Add pages
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onExport(pages.map((p) => p.id))}
            disabled={isWorking}
          >
            <Icon name="export" size={20} />
            Export
          </button>
        </div>
      )}
    </div>
  )
}
