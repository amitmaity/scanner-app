/** User preferences, kept in localStorage so they're available before the database opens. */
import type { ScanMode } from '../types'

export type PageSize = 'fit' | 'a4' | 'letter' | 'legal'
export type PdfQuality = 'best' | 'balanced' | 'small'
export type OcrLanguage = 'eng' | 'spa' | 'fra' | 'deu' | 'ita' | 'por'
export type SortOrder = 'recent' | 'name'

export interface Settings {
  scanMode: ScanMode
  /** Take the photo automatically once a page is held steady. */
  autoCapture: boolean
  /** Open the crop and filter screens after every photo instead of scanning on. */
  adjustEachPage: boolean
  /** Read text on new pages in the background so scans can be searched. */
  autoOcr: boolean
  ocrLanguage: OcrLanguage
  pageSize: PageSize
  pdfQuality: PdfQuality
  searchablePdf: boolean
  sortOrder: SortOrder
}

export const DEFAULT_SETTINGS: Settings = {
  scanMode: 'document',
  autoCapture: true,
  adjustEachPage: false,
  autoOcr: true,
  ocrLanguage: 'eng',
  pageSize: 'a4',
  pdfQuality: 'best',
  searchablePdf: true,
  sortOrder: 'recent',
}

const ALLOWED: { [K in keyof Settings]: readonly Settings[K][] } = {
  scanMode: ['document', 'whiteboard', 'book', 'idcard', 'businesscard'],
  autoCapture: [true, false],
  adjustEachPage: [true, false],
  autoOcr: [true, false],
  ocrLanguage: ['eng', 'spa', 'fra', 'deu', 'ita', 'por'],
  pageSize: ['fit', 'a4', 'letter', 'legal'],
  pdfQuality: ['best', 'balanced', 'small'],
  searchablePdf: [true, false],
  sortOrder: ['recent', 'name'],
}

const STORAGE_KEY = 'scanner-settings'

/** Saved settings, with the default for anything missing or no longer valid. */
export function loadSettings(): Settings {
  let saved: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (typeof parsed === 'object' && parsed !== null) saved = parsed as Record<string, unknown>
  } catch {
    // Blocked or corrupted storage: use the defaults.
  }
  const entries = Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) => {
    const allowed = ALLOWED[key as keyof Settings] as readonly unknown[]
    return [key, allowed.includes(saved[key]) ? saved[key] : fallback]
  })
  return Object.fromEntries(entries) as Settings
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Private mode or full storage: the choice lasts for this session.
  }
}
