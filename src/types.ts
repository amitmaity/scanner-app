export interface Point {
  x: number
  y: number
}

export type FilterMode = 'auto' | 'color' | 'lighttext' | 'whiteboard' | 'grayscale' | 'blackwhite'

export interface FilterSettings {
  mode: FilterMode
  brightness: number
  contrast: number
  rotation: number
}

/** What the camera is pointed at. Decides the default filter and how shots become pages. */
export type ScanMode = 'document' | 'whiteboard' | 'book' | 'idcard' | 'businesscard'

export type StrokeTool = 'erase' | 'pen' | 'highlighter'

/**
 * One brush stroke on a page. Points are fractions (0–1) of the cropped page
 * before rotation, so strokes render the same at any size and survive turning
 * the page. `erase` fills the brushed area from its surroundings.
 */
export interface Stroke {
  tool: StrokeTool
  color: string
  /** Brush diameter as a fraction of the page's long side. */
  size: number
  points: Point[]
}

/** A recognised word and its box, as fractions (0–1) of the saved page image. */
export interface TextWord {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface TextLine {
  words: TextWord[]
}

export interface PageText {
  text: string
  lines: TextLine[]
  language: string
}

export interface Page {
  id: string
  originalBlob: Blob
  corners: Point[]
  filter: FilterSettings
  /** Cleanup and markup, in the order they were drawn. */
  strokes: Stroke[]
  mode: ScanMode
  /** Recognised text, or null when the page hasn't been read since it last changed. */
  text: PageText | null
  processedBlob: Blob | null
  /** Small JPEG for the page grid; persisted so launch doesn't decode every page. */
  thumbnailBlob: Blob | null
  thumbnailUrl: string | null
  createdAt: number
}

export interface ScanDocument {
  id: string
  name: string
  pages: Page[]
  createdAt: number
  updatedAt: number
}

export type AppStep = 'home' | 'capture' | 'crop' | 'enhance' | 'pages' | 'review' | 'markup'

export interface PendingCapture {
  blob: Blob
  imageUrl: string
  width: number
  height: number
  corners: Point[]
  mode: ScanMode
}

/** A photo or imported page ready to be turned into a saved page. */
export interface CaptureInput {
  blob: Blob
  corners: Point[]
  mode: ScanMode
  filter: FilterSettings
}

export const DEFAULT_FILTER: FilterSettings = {
  mode: 'auto',
  brightness: 0,
  contrast: 0,
  rotation: 0,
}

const MODE_FILTERS: Record<ScanMode, FilterMode> = {
  document: 'auto',
  whiteboard: 'whiteboard',
  book: 'auto',
  // Cards carry photos and coloured print that background whitening would harm.
  idcard: 'color',
  businesscard: 'color',
}

/** The filter a fresh scan in `mode` starts with. */
export function defaultFilterFor(mode: ScanMode): FilterSettings {
  return { ...DEFAULT_FILTER, mode: MODE_FILTERS[mode] }
}

export function createId(): string {
  return crypto.randomUUID()
}
