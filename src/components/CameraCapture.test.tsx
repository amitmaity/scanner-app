import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../lib/settings'

vi.mock('../lib/cv/client', () => ({ detectQuad: vi.fn(), loadOpenCV: vi.fn() }))
vi.mock('../lib/captures', () => ({ capturesFromPhoto: vi.fn() }))
vi.mock('../lib/detectEdges', () => ({ detectDocumentEdges: vi.fn() }))
vi.mock('../lib/idCard', () => ({ composeIdCard: vi.fn() }))
vi.mock('../lib/image', async (importOriginal) => {
  const canvas = () => document.createElement('canvas')
  return {
    ...(await importOriginal<typeof import('../lib/image')>()),
    canvasToBlob: vi.fn(),
    canvasToRaw: vi.fn(() => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) })),
    get2d: vi.fn(() => ({ drawImage: vi.fn() })),
    normalizeImageOrientation: vi.fn(),
    scaleVideoFrame: vi.fn(canvas),
  }
})

import { capturesFromPhoto } from '../lib/captures'
import { detectQuad, loadOpenCV } from '../lib/cv/client'
import { detectDocumentEdges } from '../lib/detectEdges'
import { fullFrame } from '../lib/geometry'
import { composeIdCard } from '../lib/idCard'
import { canvasToBlob } from '../lib/image'
import { defaultFilterFor, type ScanMode } from '../types'
import { CameraCapture } from './CameraCapture'

type Props = Parameters<typeof CameraCapture>[0]

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    settings: { ...DEFAULT_SETTINGS, autoCapture: false },
    onSettingsChange: vi.fn(),
    isRetake: false,
    pageCount: 0,
    lastThumbnailUrl: null,
    onCapture: vi.fn(),
    onScan: vi.fn(),
    onImport: vi.fn(),
    onDone: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  }
}

function fakeStream() {
  const track = { stop: vi.fn() }
  return {
    track,
    stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream,
  }
}

function mockGetUserMedia() {
  const resolvers: ((stream: MediaStream) => void)[] = []
  const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => resolvers.push(resolve)))
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  })
  return { getUserMedia, resolvers }
}

describe('CameraCapture', () => {
  beforeEach(() => {
    vi.mocked(detectQuad).mockReset().mockResolvedValue(null)
    vi.mocked(loadOpenCV).mockReset().mockResolvedValue()
    vi.mocked(canvasToBlob)
      .mockReset()
      .mockResolvedValue(new Blob(['photo']))
    vi.mocked(detectDocumentEdges).mockReset().mockResolvedValue(fullFrame(640, 480))
    vi.mocked(composeIdCard)
      .mockReset()
      .mockResolvedValue({ blob: new Blob(['sheet']), width: 2480, height: 3508 })
    vi.mocked(capturesFromPhoto)
      .mockReset()
      .mockImplementation(async (image, mode) => [
        { blob: image.blob, corners: fullFrame(640, 480), mode, filter: defaultFilterFor(mode) },
      ])
    // jsdom's <video> never plays, so give it the size of a running one.
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:capture')
  })

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
  })

  /** Renders the camera with a stream already running. */
  async function openCamera(overrides: Partial<Props> = {}) {
    const { resolvers } = mockGetUserMedia()
    const props = makeProps(overrides)
    const view = render(<CameraCapture {...props} />)
    const camera = fakeStream()
    await act(async () => resolvers[0](camera.stream))
    return { props, camera, ...view }
  }
  const inMode = (scanMode: ScanMode) => ({
    settings: { ...DEFAULT_SETTINGS, autoCapture: false, scanMode },
  })
  const shoot = async () => {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Capture' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Capture' }))
  }

  it('saves each photo and keeps the camera running for the next', async () => {
    const { props, camera } = await openCamera()

    await shoot()
    await waitFor(() => expect(props.onScan).toHaveBeenCalledTimes(1))
    await shoot()
    await waitFor(() => expect(props.onScan).toHaveBeenCalledTimes(2))

    expect(props.onCapture).not.toHaveBeenCalled()
    expect(camera.track.stop).not.toHaveBeenCalled()
  })

  it('goes to the crop screen when each page is to be adjusted, or for a retake', async () => {
    const { props, camera } = await openCamera({ isRetake: true })

    await shoot()

    await waitFor(() =>
      expect(props.onCapture).toHaveBeenCalledWith(
        expect.objectContaining({ imageUrl: 'blob:capture', mode: 'document' }),
      ),
    )
    expect(props.onScan).not.toHaveBeenCalled()
    expect(camera.track.stop).toHaveBeenCalled()
  })

  it('takes the photo by itself once a page is held steady', async () => {
    vi.mocked(detectQuad).mockResolvedValue(fullFrame(300, 200))
    const { props } = await openCamera({ settings: { ...DEFAULT_SETTINGS } })

    await waitFor(() => expect(props.onScan).toHaveBeenCalledTimes(1), { timeout: 4000 })
  })

  it('puts both sides of an ID card on one page', async () => {
    const { props } = await openCamera(inMode('idcard'))

    await shoot()
    expect(await screen.findByText(/turn the card over/i)).toBeInTheDocument()
    expect(props.onScan).not.toHaveBeenCalled()
    await shoot()

    await waitFor(() => expect(props.onScan).toHaveBeenCalledTimes(1))
    expect(vi.mocked(composeIdCard).mock.calls[0][0]).toHaveLength(2)
    expect(vi.mocked(props.onScan).mock.calls[0][0]).toEqual([
      expect.objectContaining({ mode: 'idcard', corners: fullFrame(2480, 3508) }),
    ])
  })

  it('can save an ID card without its back', async () => {
    const { props } = await openCamera(inMode('idcard'))

    await shoot()
    fireEvent.click(await screen.findByRole('button', { name: 'Skip the back' }))

    await waitFor(() => expect(props.onScan).toHaveBeenCalledTimes(1))
    expect(vi.mocked(composeIdCard).mock.calls[0][0]).toHaveLength(1)
  })

  it('discards a photo when the camera is closed before it is ready', async () => {
    let finish!: () => void
    vi.mocked(loadOpenCV).mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    const { props, unmount } = await openCamera()

    await shoot()
    unmount()
    await act(async () => finish())

    expect(props.onScan).not.toHaveBeenCalled()
  })

  it('imports several files at once', async () => {
    const { props, container } = await openCamera(inMode('whiteboard'))
    const files = [new File(['a'], 'a.jpg'), new File(['b'], 'b.pdf')]

    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files } })

    expect(props.onImport).toHaveBeenCalledWith(files, 'whiteboard')
  })

  it('stops a camera stream that resolves after a newer request', async () => {
    const { getUserMedia, resolvers } = mockGetUserMedia()

    // StrictMode mounts, unmounts and remounts, so two requests overlap — the
    // same shape as tapping "Try again" twice while a permission prompt is open.
    render(
      <StrictMode>
        <CameraCapture {...makeProps()} />
      </StrictMode>,
    )
    expect(getUserMedia).toHaveBeenCalledTimes(2)

    const stale = fakeStream()
    const current = fakeStream()
    await act(async () => {
      resolvers[0](stale.stream)
      resolvers[1](current.stream)
    })

    expect(stale.track.stop).toHaveBeenCalled()
    expect(current.track.stop).not.toHaveBeenCalled()
  })

  it('stops the camera when a request resolves after unmount', async () => {
    const { resolvers } = mockGetUserMedia()
    const { unmount } = render(<CameraCapture {...makeProps()} />)

    unmount()
    const late = fakeStream()
    await act(async () => {
      resolvers[0](late.stream)
    })

    expect(late.track.stop).toHaveBeenCalled()
  })
})
