/**
 * Canvas to image file. Chrome runs `canvas.toBlob` only while the page is
 * idle, and a camera preview or a spinner keeps it from ever being idle: a page
 * that encodes in 80 ms then takes 3 seconds. A worker isn't affected.
 */

export interface EncodeRequest {
  id: number
  bitmap: ImageBitmap
  type: string
  quality: number
}

export interface EncodeResponse {
  id: number
  /** Null when the worker couldn't encode the image. */
  blob: Blob | null
}

let worker: Worker | null = null
/** Set once the worker proves unusable, so it isn't tried for every image. */
let isUnavailable = false
let nextId = 1
const pending = new Map<number, (blob: Blob | null) => void>()

function getWorker(): Worker | null {
  if (isUnavailable) return null
  if (worker) return worker
  if (
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  ) {
    isUnavailable = true
    return null
  }
  worker = new Worker(new URL('./encode.worker.ts', import.meta.url), {
    type: 'module',
    name: 'encode',
  })
  worker.onmessage = ({ data }: MessageEvent<EncodeResponse>) => {
    pending.get(data.id)?.(data.blob)
    pending.delete(data.id)
  }
  worker.onerror = (event) => {
    event.preventDefault()
    isUnavailable = true
    worker?.terminate()
    worker = null
    for (const settle of pending.values()) settle(null)
    pending.clear()
  }
  return worker
}

async function encodeInWorker(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  const target = getWorker()
  if (!target) return null
  const bitmap = await createImageBitmap(canvas)
  const id = nextId++
  return new Promise((resolve) => {
    pending.set(id, resolve)
    const request: EncodeRequest = { id, bitmap, type, quality }
    target.postMessage(request, [bitmap])
  })
}

export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> {
  const encoded = await encodeInWorker(canvas, type, quality).catch(() => null)
  if (encoded) return encoded
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Failed to create blob'))),
      type,
      quality,
    )
  })
}
