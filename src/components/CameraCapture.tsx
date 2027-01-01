import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createAutoCapture } from '../lib/autoCapture'
import { capturesFromPhoto } from '../lib/captures'
import { detectDocumentEdges } from '../lib/detectEdges'
import { cameraErrorFromUnknown, ERROR_MESSAGES, normalizeError } from '../lib/errors'
import { detectQuad, loadOpenCV } from '../lib/cv/client'
import { fullFrame } from '../lib/geometry'
import { composeIdCard, type CardSide } from '../lib/idCard'
import {
  CAPTURE_JPEG_QUALITY,
  canvasToBlob,
  canvasToRaw,
  createCanvas,
  get2d,
  normalizeImageOrientation,
  scaleVideoFrame,
  type NormalizedImage,
} from '../lib/image'
import { IMPORT_ACCEPT, isPdf } from '../lib/importFiles'
import type { Settings } from '../lib/settings'
import {
  defaultFilterFor,
  type CaptureInput,
  type PendingCapture,
  type Point,
  type ScanMode,
} from '../types'
import { Icon } from './Icon'

interface CameraCaptureProps {
  settings: Settings
  onSettingsChange: (settings: Partial<Settings>) => void
  /** Replacing one page's photo: takes a single shot and goes on to the crop. */
  isRetake: boolean
  /** Pages in the scan, including photos still being processed. */
  pageCount: number
  lastThumbnailUrl: string | null
  /** A photo to crop and filter before it's saved. */
  onCapture: (capture: PendingCapture) => void
  /** Photos to save straight away while scanning continues. */
  onScan: (captures: CaptureInput[]) => void
  onImport: (files: File[], mode: ScanMode) => void
  onDone: () => void
  onCancel: () => void
}

const MODES: { id: ScanMode; label: string }[] = [
  { id: 'whiteboard', label: 'Whiteboard' },
  { id: 'book', label: 'Book' },
  { id: 'document', label: 'Document' },
  { id: 'idcard', label: 'ID card' },
  { id: 'businesscard', label: 'Business card' },
]

/** Up to 4K: the browser picks the closest size the camera supports. */
const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: { ideal: 'environment' },
  width: { ideal: 3840 },
  height: { ideal: 2160 },
}
/** Some devices never resolve takePhoto(); fall back to the video frame. */
const PHOTO_TIMEOUT_MS = 4000

/** The live outline is found on a small copy, a few times a second. */
const LIVE_DETECT_SIDE = 480
const LIVE_DETECT_INTERVAL_MS = 160
const LIVE_DETECT_RETRY_MS = 5000

type Stage = 'preparing' | 'loading-tools' | 'detecting'

const STAGE_MESSAGES: Record<Stage, string> = {
  preparing: 'Processing photo…',
  'loading-tools': 'Loading scanning tools…',
  detecting: 'Detecting edges…',
}

interface ImageCaptureLike {
  takePhoto(): Promise<Blob>
}
type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike

/**
 * A still at the sensor's full resolution, which is usually well above the
 * video stream's. Only Chromium implements ImageCapture; returns null where
 * it's missing, fails or stalls.
 */
async function takeFullResolutionPhoto(stream: MediaStream): Promise<Blob | null> {
  const ImageCaptureImpl = (window as Window & { ImageCapture?: ImageCaptureConstructor })
    .ImageCapture
  const [track] = stream.getVideoTracks()
  if (!ImageCaptureImpl || !track) return null

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      new ImageCaptureImpl(track).takePhoto(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), PHOTO_TIMEOUT_MS)
      }),
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** `torch` is missing from TypeScript's DOM types. */
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean }

function supportsTorch(stream: MediaStream | null): boolean {
  const track = stream?.getVideoTracks()[0]
  if (typeof track?.getCapabilities !== 'function') return false
  return (track.getCapabilities() as TorchCapabilities).torch === true
}

function grabVideoFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = createCanvas(video.videoWidth, video.videoHeight)
  get2d(canvas).drawImage(video, 0, 0)
  return canvas
}

interface LiveOutline {
  corners: Point[]
  width: number
  height: number
  /** How close to being captured automatically, 0–1. */
  progress: number
}

export function CameraCapture({
  settings,
  onSettingsChange,
  isRetake,
  pageCount,
  lastThumbnailUrl,
  onCapture,
  onScan,
  onImport,
  onDone,
  onCancel,
}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  /** Bumped whenever the camera is stopped or restarted, so a getUserMedia call
   * that resolves late (e.g. "Try again" tapped twice) stops its own stream
   * instead of orphaning whichever one was assigned first. */
  const requestIdRef = useRef(0)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stage, setStage] = useState<Stage | null>(null)
  const [outline, setOutline] = useState<LiveOutline | null>(null)
  const [torchOn, setTorchOn] = useState(false)
  const [flash, setFlash] = useState(false)
  /** The front of an ID card, while waiting for the back. */
  const [cardFront, setCardFront] = useState<CardSide | null>(null)
  const [autoCapture] = useState(createAutoCapture)
  /** Closing the camera part-way through a photo discards it. */
  const isOpenRef = useRef(false)
  const isCapturing = stage !== null

  const mode = isRetake ? 'document' : settings.scanMode
  // Cards and books combine or split photos, so there's no single crop to adjust.
  const adjusts = isRetake || (settings.adjustEachPage && mode !== 'book' && mode !== 'idcard')

  const stopStream = useCallback(() => {
    requestIdRef.current += 1
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setStream(null)
    setTorchOn(false)
    setOutline(null)
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  const startCamera = useCallback(async () => {
    stopStream()
    const requestId = requestIdRef.current
    setError(null)

    if (!navigator.mediaDevices?.getUserMedia) {
      setError(ERROR_MESSAGES.CAMERA_NOT_FOUND)
      return
    }

    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: VIDEO_CONSTRAINTS,
        audio: false,
      })
      if (requestId !== requestIdRef.current) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = media
      setStream(media)
      if (videoRef.current) {
        videoRef.current.srcObject = media
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return
      setError(cameraErrorFromUnknown(err).message)
    }
  }, [stopStream])

  useEffect(() => {
    isOpenRef.current = true
    void startCamera()
    const requestIds = requestIdRef
    return () => {
      isOpenRef.current = false
      requestIds.current += 1
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [startCamera])

  useEffect(() => {
    if (stream && videoRef.current) {
      videoRef.current.srcObject = stream
    }
  }, [stream])

  /** Hands a photo on: to the crop screen, or straight into the scan. */
  const deliver = async (image: NormalizedImage) => {
    if (adjusts) {
      // Reuse the decoded pixels rather than decoding the JPEG again.
      const corners = await detectDocumentEdges(image.canvas, image.width, image.height)
      if (!isOpenRef.current) return
      stopStream()
      // Created last so a failed load or detection doesn't leak the URL.
      onCapture({
        blob: image.blob,
        imageUrl: URL.createObjectURL(image.blob),
        width: image.width,
        height: image.height,
        corners,
        mode,
      })
      return
    }

    const captures = await capturesFromPhoto(image, mode)
    if (!isOpenRef.current) return
    if (mode !== 'idcard') {
      onScan(captures)
      return
    }
    const [{ blob, corners }] = captures
    if (!cardFront) {
      setCardFront({ blob, corners })
      return
    }
    await finishCard([cardFront, { blob, corners }])
  }

  const finishCard = async (sides: CardSide[]) => {
    const sheet = await composeIdCard(sides)
    if (!isOpenRef.current) return
    setCardFront(null)
    onScan([
      {
        blob: sheet.blob,
        corners: fullFrame(sheet.width, sheet.height),
        mode: 'idcard',
        filter: defaultFilterFor('idcard'),
      },
    ])
  }

  /** Runs one photo through to `deliver`, showing progress and any failure. */
  const processImage = async (prepare: () => Promise<NormalizedImage>) => {
    setStage('preparing')
    setError(null)
    try {
      const image = await prepare()
      setStage('loading-tools')
      await loadOpenCV()
      setStage('detecting')
      await deliver(image)
    } catch (err) {
      const { code, message } = normalizeError(err, 'CAPTURE_FAILED')
      if (code === 'OPENCV_LOAD_FAILED' || code === 'OPENCV_TIMEOUT') {
        setError(message)
      } else {
        setError('Could not process this image. Try another file or retake the photo.')
      }
      if (!streamRef.current && isOpenRef.current) void startCamera()
    } finally {
      setStage(null)
    }
  }

  /** Saves an ID card with only its front. */
  const processCardFront = async () => {
    if (!cardFront) return
    setStage('preparing')
    try {
      await finishCard([cardFront])
    } catch {
      setError('Could not process this image. Try another file or retake the photo.')
    } finally {
      setStage(null)
    }
  }

  const captureFromCamera = async () => {
    const video = videoRef.current
    const media = streamRef.current
    if (!video || !video.videoWidth || !media) {
      setError(ERROR_MESSAGES.CAPTURE_FAILED)
      return
    }

    let frame: HTMLCanvasElement
    try {
      // Grab the frame first so there's always something to fall back on.
      frame = grabVideoFrame(video)
    } catch {
      setError(ERROR_MESSAGES.CAPTURE_FAILED)
      return
    }
    autoCapture.captured()
    setOutline(null)
    setFlash(true)

    await processImage(async () => {
      const photo = await takeFullResolutionPhoto(media)
      if (photo) {
        try {
          const still = await normalizeImageOrientation(photo)
          if (still.width * still.height >= frame.width * frame.height) return still
        } catch {
          // Fall through to the video frame.
        }
      }
      // A video frame is already upright, so it's encoded once with no
      // orientation pass.
      const blob = await canvasToBlob(frame, 'image/jpeg', CAPTURE_JPEG_QUALITY)
      return { blob, canvas: frame, width: frame.width, height: frame.height }
    })
  }

  // The detection loop below outlives renders, so it calls the latest version.
  const captureRef = useRef(captureFromCamera)
  useEffect(() => {
    captureRef.current = captureFromCamera
  })

  const isLive = stream !== null && !isCapturing
  const wantsAutoCapture = settings.autoCapture

  useEffect(() => {
    if (!isLive) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const check = async () => {
      const video = videoRef.current
      if (video?.videoWidth && !document.hidden) {
        const frame = scaleVideoFrame(video, LIVE_DETECT_SIDE)
        let corners: Point[] | null
        try {
          corners = await detectQuad(canvasToRaw(frame))
        } catch {
          // Scanning tools aren't available, or still downloading. The shutter
          // reports that; the outline is only a guide, so just try again later.
          if (stopped) return
          setOutline(null)
          timer = setTimeout(() => void check(), LIVE_DETECT_RETRY_MS)
          return
        }
        if (stopped) return
        const isSteady = autoCapture.update(corners, frame)
        setOutline(
          corners && {
            corners,
            width: frame.width,
            height: frame.height,
            progress: wantsAutoCapture ? autoCapture.progress() : 0,
          },
        )
        // Taking the photo ends this loop; a new one starts once it's done.
        if (isSteady && wantsAutoCapture) void captureRef.current()
      }
      timer = setTimeout(() => void check(), LIVE_DETECT_INTERVAL_MS)
    }

    void check()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [isLive, wantsAutoCapture, autoCapture])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    try {
      await track.applyConstraints({
        advanced: [{ torch: !torchOn } as MediaTrackConstraintSet],
      })
      setTorchOn(!torchOn)
    } catch {
      setError('Could not switch the light on.')
    }
  }

  const changeMode = (next: ScanMode) => {
    setCardFront(null)
    autoCapture.reset()
    onSettingsChange({ scanMode: next })
  }

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (files.length === 0) return
    // One photo goes through the same steps as a photo just taken.
    if (files.length === 1 && !isPdf(files[0]) && (adjusts || mode === 'idcard')) {
      await processImage(() => normalizeImageOrientation(files[0]))
      return
    }
    stopStream()
    onImport(files, mode)
  }

  const overlayMessage = stage ? STAGE_MESSAGES[stage] : ''
  const hint = cardFront
    ? 'Now turn the card over and capture the back'
    : mode === 'idcard'
      ? 'Capture the front of the card'
      : mode === 'book'
        ? 'Fit both pages in view'
        : outline && wantsAutoCapture
          ? outline.progress > 0
            ? 'Hold steady…'
            : 'Page found'
          : stream && wantsAutoCapture
            ? 'Looking for a page…'
            : null

  return (
    <div className="capture-screen">
      <div className="capture-header">
        <button
          type="button"
          className="btn btn-icon btn-clear"
          onClick={() => {
            stopStream()
            onCancel()
          }}
          aria-label="Close camera"
        >
          <Icon name="close" />
        </button>
        <h2>{isRetake ? 'Retake page' : 'Scan'}</h2>
        <button
          type="button"
          className={`chip ${settings.autoCapture ? 'active' : ''}`}
          aria-pressed={settings.autoCapture}
          onClick={() => onSettingsChange({ autoCapture: !settings.autoCapture })}
        >
          Auto-capture
        </button>
        {supportsTorch(stream) && (
          <button
            type="button"
            className={`btn btn-icon btn-clear ${torchOn ? 'active' : ''}`}
            aria-pressed={torchOn}
            aria-label="Light"
            onClick={() => void toggleTorch()}
          >
            <Icon name="torch" />
          </button>
        )}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-ghost" onClick={() => void startCamera()}>
            Try again
          </button>
        </div>
      )}

      <div className="camera-container">
        {stream ? (
          <video ref={videoRef} autoPlay playsInline muted className="camera-preview" />
        ) : (
          <div className="camera-placeholder">
            <p>No camera — import photos or a PDF instead</p>
          </div>
        )}
        {outline && (
          // "slice" crops the drawing exactly as object-fit: cover crops the video.
          <svg
            className={`live-outline ${outline.progress > 0 ? 'steady' : ''}`}
            viewBox={`0 0 ${outline.width} ${outline.height}`}
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
          >
            <polygon points={outline.corners.map((p) => `${p.x},${p.y}`).join(' ')} />
          </svg>
        )}
        {flash && <div className="camera-flash" onAnimationEnd={() => setFlash(false)} />}
        {hint && !isCapturing && (
          <div className="camera-hint">
            <span role="status">{hint}</span>
            {cardFront && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void processCardFront()}
              >
                Skip the back
              </button>
            )}
          </div>
        )}
        {isCapturing && (
          <div className="camera-busy" role="status">
            <div className="spinner" />
            <span>{overlayMessage}</span>
          </div>
        )}
      </div>

      {!isRetake && (
        <div className="scan-modes" role="radiogroup" aria-label="What are you scanning?">
          {MODES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              className={`scan-mode ${mode === id ? 'active' : ''}`}
              disabled={isCapturing}
              onClick={() => changeMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="capture-actions">
        <button
          type="button"
          className="capture-side"
          onClick={() => fileInputRef.current?.click()}
          disabled={isCapturing}
        >
          <Icon name="import" />
          <span>Import</span>
        </button>
        <button
          type="button"
          className="shutter-btn"
          onClick={() => void captureFromCamera()}
          disabled={!stream || isCapturing}
          aria-label="Capture"
        />
        {pageCount > 0 && !isRetake ? (
          <button
            type="button"
            className="capture-side capture-done"
            onClick={() => {
              stopStream()
              onDone()
            }}
            disabled={isCapturing}
            aria-label={`Done, ${pageCount} page${pageCount === 1 ? '' : 's'}`}
          >
            <span className="capture-stack">
              {lastThumbnailUrl ? <img src={lastThumbnailUrl} alt="" /> : <Icon name="check" />}
              <span className="capture-count">{pageCount}</span>
            </span>
            <span>Done</span>
          </button>
        ) : (
          <div className="capture-side" />
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept={isRetake ? 'image/*' : IMPORT_ACCEPT}
        multiple={!isRetake}
        hidden
        onChange={(e) => void handleFileChange(e)}
      />
    </div>
  )
}
