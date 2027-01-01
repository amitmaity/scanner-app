import { describe, expect, it } from 'vitest'
import { toPageText, type OcrBlock } from './ocr'

function word(text: string, x0: number, confidence = 95) {
  return { text, confidence, bbox: { x0, y0: 100, x1: x0 + 100, y1: 140 } }
}

function block(...lines: ReturnType<typeof word>[][]): OcrBlock {
  return { paragraphs: [{ lines: lines.map((words) => ({ words })) }] }
}

describe('toPageText', () => {
  const size = { width: 1000, height: 2000 }

  it('joins words into lines and paragraphs, with boxes as fractions', () => {
    const result = toPageText(
      [
        block([word('Hello', 100), word('there', 250)], [word('again', 100)]),
        block([word('Bye', 0)]),
      ],
      size,
      'eng',
    )

    expect(result.text).toBe('Hello there\nagain\n\nBye')
    expect(result.language).toBe('eng')
    expect(result.lines[0].words[0]).toEqual({
      text: 'Hello',
      x: 0.1,
      y: 0.05,
      width: 0.1,
      height: 0.02,
    })
  })

  it('drops specks and shadows read as words', () => {
    const result = toPageText(
      [block([word('Total', 0), word('|', 200, 12), word(' ', 300)])],
      size,
      'eng',
    )
    expect(result.text).toBe('Total')
    expect(result.lines[0].words).toHaveLength(1)
  })

  it('returns empty text for a blank page', () => {
    expect(toPageText(null, size, 'eng')).toEqual({ text: '', lines: [], language: 'eng' })
  })
})
