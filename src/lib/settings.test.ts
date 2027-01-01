import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings'

describe('settings', () => {
  beforeEach(() => localStorage.clear())

  it('remembers choices', () => {
    saveSettings({ ...DEFAULT_SETTINGS, pageSize: 'letter', autoCapture: false })
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, pageSize: 'letter', autoCapture: false })
  })

  it('replaces values it does not recognise with the defaults', () => {
    localStorage.setItem(
      'scanner-settings',
      JSON.stringify({ pageSize: 'a3', scanMode: 'book', extra: 1 }),
    )
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, scanMode: 'book' })
  })

  it('survives corrupted storage', () => {
    localStorage.setItem('scanner-settings', '{oops')
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
  })
})
