/** Encodes images away from the page. See encode.ts for why. */
import type { EncodeRequest, EncodeResponse } from './encode'

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<EncodeRequest>) => void) | null
  postMessage(message: EncodeResponse): void
}

async function encode({ id, bitmap, type, quality }: EncodeRequest): Promise<EncodeResponse> {
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return { id, blob: null }
    ctx.drawImage(bitmap, 0, 0)
    return { id, blob: await canvas.convertToBlob({ type, quality }) }
  } catch {
    return { id, blob: null }
  } finally {
    bitmap.close()
  }
}

scope.onmessage = (event) => {
  void encode(event.data).then((response) => scope.postMessage(response))
}
