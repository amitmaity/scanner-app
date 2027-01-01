/** Finding and ordering saved scans. */
import type { ScanDocument } from '../types'
import type { SortOrder } from './settings'

export interface LibraryEntry {
  doc: ScanDocument
  /** The text around the first match, when the search matched inside a page. */
  excerpt: string | null
  /** 1-based number of the page that text is on. */
  pageNumber: number | null
}

const EXCERPT_BEFORE = 30
const EXCERPT_AFTER = 60

/** Ignores case, accents and line breaks, so searches match what people type. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').toLowerCase()
}

function excerptAround(text: string, query: string): string | null {
  const flat = text.normalize('NFC').replace(/\s+/g, ' ')
  const at = fold(flat).indexOf(query)
  if (at < 0) return null
  const start = Math.max(0, at - EXCERPT_BEFORE)
  const end = Math.min(flat.length, at + query.length + EXCERPT_AFTER)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`
}

/** Scans whose name or recognised text contains `search`, in the chosen order. */
export function filterLibrary(
  documents: ScanDocument[],
  search: string,
  sortOrder: SortOrder,
): LibraryEntry[] {
  const query = fold(search.trim())
  const entries = documents.flatMap((doc): LibraryEntry[] => {
    if (!query || fold(doc.name).includes(query)) return [{ doc, excerpt: null, pageNumber: null }]
    for (const [i, page] of doc.pages.entries()) {
      const excerpt = page.text ? excerptAround(page.text.text, query) : null
      if (excerpt !== null) return [{ doc, excerpt, pageNumber: i + 1 }]
    }
    return []
  })
  return entries.sort((a, b) =>
    sortOrder === 'name'
      ? a.doc.name.localeCompare(b.doc.name, undefined, { numeric: true, sensitivity: 'base' })
      : b.doc.updatedAt - a.doc.updatedAt,
  )
}
