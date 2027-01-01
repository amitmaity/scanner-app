// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildVCard, parseContact } from './contact'

const CARD = `Northwind Solutions
Priya Raman
Senior Product Designer
+1 (415) 555-0134
Fax: +1 415 555 0199
priya.raman@northwind.example
www.northwind.example
500 Market Street, Suite 12
San Francisco 94105`

describe('parseContact', () => {
  it('sorts a card’s lines into fields', () => {
    expect(parseContact(CARD)).toEqual({
      name: 'Priya Raman',
      title: 'Senior Product Designer',
      company: 'Northwind Solutions',
      phone: '+1 (415) 555-0134',
      email: 'priya.raman@northwind.example',
      website: 'www.northwind.example',
      address: '500 Market Street, Suite 12, San Francisco 94105',
    })
  })

  it('finds names with accents and prefixes', () => {
    expect(parseContact('Dr. José Núñez\njose@clinic.example').name).toBe('Dr. José Núñez')
  })

  it('leaves everything blank for text that isn’t a card', () => {
    expect(Object.values(parseContact('')).join('')).toBe('')
  })
})

describe('buildVCard', () => {
  it('writes a vCard with escaped values', async () => {
    const blob = buildVCard({ ...parseContact(CARD), company: 'Smith, Lee; Co' })
    const text = await blob.text()

    expect(blob.type).toBe('text/vcard')
    expect(text).toContain('BEGIN:VCARD\r\nVERSION:3.0\r\nN:Raman;Priya;;;\r\nFN:Priya Raman\r\n')
    expect(text).toContain('ORG:Smith\\, Lee\\; Co\r\n')
    expect(text).toContain('EMAIL;TYPE=WORK:priya.raman@northwind.example\r\n')
    expect(text.endsWith('END:VCARD\r\n')).toBe(true)
  })

  it('leaves out empty fields', async () => {
    const text = await buildVCard({ ...parseContact(''), name: 'Cher' }).text()
    expect(text).toContain('N:;Cher;;;')
    expect(text).not.toMatch(/TEL|EMAIL|ADR/)
  })
})
