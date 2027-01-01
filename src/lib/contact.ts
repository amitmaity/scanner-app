/** Turns the text on a business card into a contact the phone can save. */

export interface Contact {
  name: string
  title: string
  company: string
  phone: string
  email: string
  website: string
  address: string
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/
const WEBSITE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?/i
const PHONE = /\+?\(?\d[\d\s().-]{6,}\d/
const JOB_TITLE =
  /\b(manager|director|engineer|developer|designer|officer|president|founder|partner|consultant|analyst|specialist|executive|head|lead|chief|ceo|cto|cfo|coo|vp|architect|coordinator|counsel(?:l?or)?|teacher|professor|attorney|lawyer|agent|representative|assistant|administrator|accountant|editor|principal|advisor|adviser)\b/i
const COMPANY =
  /\b(inc|llc|ltd|limited|corp|corporation|company|co|gmbh|plc|pvt|group|studio|studios|solutions|technologies|systems|partners|associates|university|school|college|bank|agency|labs|consulting|services)\b\.?/i
const ADDRESS =
  /\b(street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|suite|floor|building|way|square|plaza|p\.?o\.? box)\b/i
/** Two to four capitalised words and no digits. */
const NAME = /^(?:(?:dr|mr|mrs|ms|prof)\.?\s+)?\p{Lu}[\p{L}'’.-]*(?:\s+\p{Lu}[\p{L}'’.-]*){1,3}$/u

/** Best guesses for each field. The user checks them before saving. */
export function parseContact(text: string): Contact {
  const contact: Contact = {
    name: '',
    title: '',
    company: '',
    phone: '',
    email: '',
    website: '',
    address: '',
  }
  const address: string[] = []
  const rest: string[] = []

  for (const line of text.split('\n').map((l) => l.trim())) {
    if (!line) continue
    const email = EMAIL.exec(line)?.[0]
    if (email) {
      contact.email ||= email
      continue
    }
    // Before the phone check: a street number with a postcode can look like one.
    if (ADDRESS.test(line) && /\d/.test(line)) {
      address.push(line)
      continue
    }
    const phone = PHONE.exec(line)?.[0]
    if (phone && phone.replace(/\D/g, '').length >= 7) {
      if (!/\bfax\b/i.test(line)) contact.phone ||= phone.trim()
      continue
    }
    const website = WEBSITE.exec(line)?.[0]
    if (website && !/\s/.test(line.replace(/^(web|website|url)\s*:?\s*/i, ''))) {
      contact.website ||= website
      continue
    }
    if (!contact.title && JOB_TITLE.test(line)) contact.title = line
    else if (!contact.company && COMPANY.test(line)) contact.company = line
    else if (/\d/.test(line) && address.length > 0) address.push(line)
    else rest.push(line)
  }

  const nameIndex = rest.findIndex((line) => NAME.test(line))
  if (nameIndex >= 0) [contact.name] = rest.splice(nameIndex, 1)
  contact.company ||= rest[0] ?? ''
  contact.address = address.join(', ')
  return contact
}

function escapeValue(value: string): string {
  return value
    .trim()
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/([,;])/g, '\\$1')
}

/** A vCard 3.0 file, the version every phone's contacts app reads. */
export function buildVCard(contact: Contact): Blob {
  const name = contact.name.trim()
  const split = name.lastIndexOf(' ')
  const family = split > 0 ? name.slice(split + 1) : ''
  const given = split > 0 ? name.slice(0, split) : name

  const fields: [string, string][] = [
    ['TITLE', contact.title],
    ['ORG', contact.company],
    ['TEL;TYPE=WORK', contact.phone],
    ['EMAIL;TYPE=WORK', contact.email],
    ['URL', contact.website],
  ]
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeValue(family)};${escapeValue(given)};;;`,
    `FN:${escapeValue(name || contact.company || contact.email || contact.phone)}`,
    ...fields
      .filter(([, value]) => value.trim())
      .map(([key, value]) => `${key}:${escapeValue(value)}`),
    ...(contact.address.trim() ? [`ADR;TYPE=WORK:;;${escapeValue(contact.address)};;;;`] : []),
    'END:VCARD',
  ]
  return new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/vcard' })
}
