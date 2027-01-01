import { describe, expect, it } from 'vitest'
import { makeDoc, makePage, makeText } from '../test/fixtures'
import { filterLibrary } from './library'

const receipts = {
  ...makeDoc(
    [makePage('a'), makePage('b', { text: makeText('Café Roma\nTotal 12.50') })],
    'receipts',
  ),
  name: 'Receipts 10',
  updatedAt: 100,
}
const contract = { ...makeDoc([makePage('c')], 'contract'), name: 'receipts 9', updatedAt: 200 }

const ids = (search: string, sort: 'recent' | 'name' = 'recent') =>
  filterLibrary([receipts, contract], search, sort).map((e) => e.doc.id)

describe('filterLibrary', () => {
  it('sorts by date or by name, counting numbers as numbers', () => {
    expect(ids('')).toEqual(['contract', 'receipts'])
    expect(ids('', 'name')).toEqual(['contract', 'receipts'])
    expect(
      filterLibrary(
        [
          { ...contract, name: 'B' },
          { ...receipts, name: 'a' },
        ],
        '',
        'name',
      ).map((e) => e.doc.name),
    ).toEqual(['a', 'B'])
  })

  it('finds text inside pages, ignoring accents, case and line breaks', () => {
    const [entry, ...others] = filterLibrary([receipts, contract], 'cafe roma total', 'recent')
    expect(others).toHaveLength(0)
    expect(entry).toMatchObject({ pageNumber: 2, excerpt: 'Café Roma Total 12.50' })
  })

  it('matches names without an excerpt', () => {
    const [entry] = filterLibrary([receipts], 'RECEIPTS', 'recent')
    expect(entry.excerpt).toBeNull()
  })

  it('returns nothing when nothing matches', () => {
    expect(ids('passport')).toEqual([])
  })
})
