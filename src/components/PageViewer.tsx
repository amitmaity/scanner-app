import { useEffect, useRef, useState, type TouchEvent } from 'react'
import type { Page } from '../types'
import { Icon, type IconName } from './Icon'

interface PageViewerProps {
  pages: Page[]
  pageId: string
  /** A change to this page is being prepared or saved. */
  isBusy: boolean
  onBack: () => void
  onOpenPage: (pageId: string) => void
  onCrop: (pageId: string) => void
  onFilter: (pageId: string) => void
  onRotate: (pageId: string) => void
  onMarkup: (pageId: string) => void
  onShowText: (pageId: string) => void
  onSaveContact: (pageId: string) => void
  onRetake: (pageId: string) => void
  onDelete: (pageId: string) => void
}

/** Finger travel, in CSS pixels, that counts as a swipe to the next page. */
const SWIPE_DISTANCE = 60

/** One page at full size, with the tools that change it. */
export function PageViewer({
  pages,
  pageId,
  isBusy,
  onBack,
  onOpenPage,
  onCrop,
  onFilter,
  onRotate,
  onMarkup,
  onShowText,
  onSaveContact,
  onRetake,
  onDelete,
}: PageViewerProps) {
  const [url, setUrl] = useState<string | null>(null)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const index = pages.findIndex((p) => p.id === pageId)
  const page = pages[index]
  const image = page ? (page.processedBlob ?? page.originalBlob) : null
  const previous = pages[index - 1]
  const next = pages[index + 1]

  useEffect(() => {
    if (!image) return
    const objectUrl = URL.createObjectURL(image)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [image])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Dialogs open over this screen keep their own keys.
      if (isBusy || document.querySelector('[role="dialog"]')) return
      if (e.key === 'ArrowLeft' && previous) onOpenPage(previous.id)
      if (e.key === 'ArrowRight' && next) onOpenPage(next.id)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isBusy, previous, next, onOpenPage])

  if (!page) return null

  const handleTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current
    touchStart.current = null
    // A zoomed-in page is being panned, not swiped.
    if (!start || isBusy || (window.visualViewport?.scale ?? 1) > 1.01) return
    const dx = e.changedTouches[0].clientX - start.x
    const dy = e.changedTouches[0].clientY - start.y
    if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return
    const target = dx < 0 ? next : previous
    if (target) onOpenPage(target.id)
  }

  const tools: { icon: IconName; label: string; run: (id: string) => void; danger?: boolean }[] = [
    { icon: 'crop', label: 'Crop', run: onCrop },
    { icon: 'filter', label: 'Filters', run: onFilter },
    { icon: 'rotate', label: 'Rotate', run: onRotate },
    { icon: 'markup', label: 'Clean up', run: onMarkup },
    { icon: 'text', label: 'Text', run: onShowText },
    ...(page.mode === 'businesscard'
      ? [{ icon: 'contact' as const, label: 'Contact', run: onSaveContact }]
      : []),
    { icon: 'camera', label: 'Retake', run: onRetake },
    { icon: 'delete', label: 'Delete', run: onDelete, danger: true },
  ]

  return (
    <div className="viewer-screen">
      <header className="toolbar">
        <div className="toolbar-left">
          <button
            type="button"
            className="btn btn-icon btn-clear"
            onClick={onBack}
            aria-label="Back"
          >
            <Icon name="back" />
          </button>
        </div>
        <h1 className="toolbar-title">
          Page {index + 1} of {pages.length}
        </h1>
        <div className="toolbar-right" />
      </header>

      <div
        className="viewer-stage"
        onTouchStart={(e) => {
          touchStart.current =
            e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
        }}
        onTouchEnd={handleTouchEnd}
      >
        {url && <img src={url} alt={`Page ${index + 1}`} className="viewer-image" />}
        {previous && (
          <button
            type="button"
            className="viewer-nav previous"
            onClick={() => onOpenPage(previous.id)}
            disabled={isBusy}
            aria-label="Previous page"
          >
            <Icon name="back" />
          </button>
        )}
        {next && (
          <button
            type="button"
            className="viewer-nav next"
            onClick={() => onOpenPage(next.id)}
            disabled={isBusy}
            aria-label="Next page"
          >
            <Icon name="forward" />
          </button>
        )}
        {isBusy && (
          <div className="preview-loading" role="status" aria-label="Working">
            <div className="spinner" />
          </div>
        )}
      </div>

      <div className="tool-row" role="toolbar" aria-label="Page tools">
        {tools.map(({ icon, label, run, danger }) => (
          <button
            key={label}
            type="button"
            className={`tool ${danger ? 'danger' : ''}`}
            onClick={() => run(page.id)}
            disabled={isBusy}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
