import { DEFAULT_FILTER, type Page, type PageText, type ScanDocument } from '../types'

export function makePage(id: string, overrides: Partial<Page> = {}): Page {
  return {
    id,
    originalBlob: new Blob(['orig']),
    corners: [],
    filter: { ...DEFAULT_FILTER },
    strokes: [],
    mode: 'document',
    text: null,
    processedBlob: new Blob(['proc']),
    thumbnailBlob: new Blob(['thumb']),
    thumbnailUrl: `blob:${id}`,
    createdAt: 1,
    ...overrides,
  }
}

export function makeDoc(pages: Page[] = [makePage('p1')], id = 'd1'): ScanDocument {
  return { id, name: 'Scan', pages, createdAt: 1, updatedAt: 1 }
}

export function makeText(text: string): PageText {
  return {
    text,
    language: 'eng',
    lines: text.split('\n').map((line, row) => ({
      words: line.split(' ').map((word, i) => ({
        text: word,
        x: 0.1 + i * 0.2,
        y: 0.1 + row * 0.05,
        width: 0.15,
        height: 0.02,
      })),
    })),
  }
}
