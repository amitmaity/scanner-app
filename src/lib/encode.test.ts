import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EncodeRequest, EncodeResponse } from './encode'

type Reply = (request: EncodeRequest) => Blob | null

function stubWorker(reply: Reply | 'crash') {
  const created = vi.fn()
  class FakeWorker {
    onmessage: ((event: { data: EncodeResponse }) => void) | null = null
    onerror: ((event: { preventDefault: () => void }) => void) | null = null
    constructor() {
      created()
    }
    postMessage(request: EncodeRequest) {
      queueMicrotask(() => {
        if (reply === 'crash') this.onerror?.({ preventDefault: () => undefined })
        else this.onmessage?.({ data: { id: request.id, blob: reply(request) } })
      })
    }
    terminate = vi.fn()
  }
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('OffscreenCanvas', class {})
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ close: vi.fn() })),
  )
  return created
}

describe('encodeCanvas', () => {
  const fromPage = new Blob(['page'])
  let encodeCanvas: typeof import('./encode').encodeCanvas

  beforeEach(async () => {
    // The module remembers its worker, so each test gets a fresh copy.
    vi.resetModules()
    ;({ encodeCanvas } = await import('./encode'))
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(fromPage))
  })

  afterEach(() => vi.unstubAllGlobals())

  const encode = () => encodeCanvas(document.createElement('canvas'), 'image/jpeg', 0.9)

  it('encodes in the worker, matching replies to requests', async () => {
    const created = stubWorker(({ id }) => new Blob([`image ${id}`]))

    const results = await Promise.all([encode(), encode()])

    expect(results[0]).not.toBe(results[1])
    expect(results).not.toContain(fromPage)
    expect(created).toHaveBeenCalledTimes(1)
  })

  it('falls back to the page where workers cannot draw', async () => {
    expect(await encode()).toBe(fromPage)
  })

  it('falls back when the worker fails, and stops trying after a crash', async () => {
    const created = stubWorker('crash')

    expect(await encode()).toBe(fromPage)
    expect(await encode()).toBe(fromPage)
    expect(created).toHaveBeenCalledTimes(1)
  })
})
