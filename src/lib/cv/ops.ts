/**
 * OpenCV work that runs inside the worker. Everything takes and returns
 * RawImage pixels, so nothing here touches the DOM, and `cv` is passed in so
 * tests can supply a fake.
 */
import type { FilterMode, Point } from '../../types'
import { computeOutputSize, isPageShaped, orderPoints } from '../geometry'
import type { CvOpRequest, FilterOptions, RawImage } from './protocol'
import type { CvMat, OpenCvModule } from './types'

/** Ignore contours smaller than this share of the image. */
const MIN_AREA_RATIO = 0.05
/** How far from the brushed area, in pixels, a cleanup looks for its colours. */
const INPAINT_RADIUS = 4
/** An outline this large is the edge of the photo itself, not of a page. */
const MAX_AREA_RATIO = 0.98
/** Corners closer to the photo's edge than this are treated as on it. */
const FRAME_MARGIN_RATIO = 0.01

export function requireCv(cv: OpenCvModule | null): OpenCvModule {
  if (!cv) throw new Error('OpenCV is not loaded')
  return cv
}

function toMat(cv: OpenCvModule, image: RawImage): CvMat {
  return cv.matFromImageData(image)
}

/** Copies an RGBA Mat out of the WebAssembly heap so it can be transferred. */
function toRaw(mat: CvMat): RawImage {
  return { width: mat.cols, height: mat.rows, data: new Uint8ClampedArray(mat.data) }
}

function matToPoints(mat: { data32S: Int32Array }): Point[] {
  const points: Point[] = []
  for (let i = 0; i < mat.data32S.length; i += 2) {
    points.push({ x: mat.data32S[i], y: mat.data32S[i + 1] })
  }
  return points
}

/** Whether any corner lies on the edge of the photo. */
function touchesFrame(points: Point[], { width, height }: RawImage): boolean {
  const margin = Math.max(width, height) * FRAME_MARGIN_RATIO
  return points.some(
    ({ x, y }) => x < margin || y < margin || x > width - margin || y > height - margin,
  )
}

/** The largest page-like quad among the outlines in a black-and-white image. */
function largestQuad(
  cv: OpenCvModule,
  binary: CvMat,
  minArea: number,
  maxArea: number,
): Point[] | null {
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()
  try {
    cv.findContours(binary, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)

    let bestArea = 0
    let bestPoints: Point[] | null = null
    for (let i = 0; i < contours.size(); i++) {
      // MatVector.get() returns a separately-owned Mat that must be deleted.
      const contour = contours.get(i)
      const hull = new cv.Mat()
      const approx = new cv.Mat()
      try {
        // The hull bridges notches, such as a finger holding the page's edge.
        cv.convexHull(contour, hull)
        const area = cv.contourArea(hull)
        if (area < minArea || area > maxArea || area <= bestArea) continue

        cv.approxPolyDP(hull, approx, 0.02 * cv.arcLength(hull, true), true)
        if (approx.rows !== 4) continue
        const points = orderPoints(matToPoints(approx))
        if (isPageShaped(points)) {
          bestArea = area
          bestPoints = points
        }
      } finally {
        approx.delete()
        hull.delete()
        contour.delete()
      }
    }
    return bestPoints
  } finally {
    contours.delete()
    hierarchy.delete()
  }
}

/**
 * Marks the edges in any colour channel. Brightness alone misses a card whose
 * colour differs from the table's but is just as dark.
 */
function findEdges(cv: OpenCvModule, src: CvMat, edges: CvMat): void {
  const channels = new cv.MatVector()
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3))
  try {
    cv.split(src, channels)
    for (let c = 0; c < 3; c++) {
      const channel = channels.get(c)
      const channelEdges = new cv.Mat()
      try {
        cv.GaussianBlur(channel, channel, new cv.Size(5, 5), 0)
        cv.Canny(channel, channelEdges, 50, 150)
        if (c === 0) channelEdges.copyTo(edges)
        else cv.max(edges, channelEdges, edges)
      } finally {
        channel.delete()
        channelEdges.delete()
      }
    }
    // Thickening the edges closes the small gaps that would otherwise leave a
    // page's outline open and its area close to zero.
    cv.dilate(edges, edges, kernel)
  } finally {
    channels.delete()
    kernel.delete()
  }
}

/** The page outline, top-left first and clockwise, or null when there isn't one. */
export function detectQuad(cv: OpenCvModule, image: RawImage): Point[] | null {
  const src = toMat(cv, image)
  const gray = new cv.Mat()
  const binary = new cv.Mat()
  const imageArea = image.width * image.height
  const minArea = imageArea * MIN_AREA_RATIO
  const maxArea = imageArea * MAX_AREA_RATIO

  try {
    findEdges(cv, src, binary)
    const fromEdges = largestQuad(cv, binary, minArea, maxArea)
    if (fromEdges) return fromEdges

    // A soft or low-contrast border has weak edges, but the page is usually
    // still brighter than what it's lying on.
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0)
    cv.threshold(gray, binary, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    const fromBrightness = largestQuad(cv, binary, minArea, maxArea)
    // Any scene splits into light and dark, so an empty desk with a shadow
    // across it can look like a page that runs off the photo.
    return fromBrightness && !touchesFrame(fromBrightness, image) ? fromBrightness : null
  } finally {
    src.delete()
    gray.delete()
    binary.delete()
  }
}

/** Warps the quad at `corners` to a flat rectangle sized by its longer edges. */
export function warpQuad(cv: OpenCvModule, image: RawImage, corners: Point[]): RawImage {
  const ordered = orderPoints(corners)
  const { width, height } = computeOutputSize(ordered)

  const src = toMat(cv, image)
  const srcTri = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    ordered.flatMap((p) => [p.x, p.y]),
  )
  const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height])
  const M = cv.getPerspectiveTransform(srcTri, dstTri)
  const dst = new cv.Mat()

  try {
    cv.warpPerspective(
      src,
      dst,
      M,
      new cv.Size(width, height),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(255, 255, 255, 255),
    )
    return toRaw(dst)
  } finally {
    src.delete()
    srcTri.delete()
    dstTri.delete()
    M.delete()
    dst.delete()
  }
}

/**
 * Adaptive-threshold neighbourhood in pixels, scaled with the image so a
 * downscaled preview looks like the full-size result. `divisor` is chosen so a
 * 1920px image gets the block size these filters used before they scaled.
 */
function thresholdBlockSize(mat: CvMat, divisor: number): number {
  const size = Math.round(Math.max(mat.cols, mat.rows) / divisor)
  return Math.max(3, size % 2 === 0 ? size + 1 : size)
}

interface WhitenOptions {
  /** Areas darker than this share of the page's white are pictures, not shadow. */
  minPaper: number
  /** Input levels stretched to black and white once the lighting is even. */
  black: number
  white: number
  saturation: number
}

const WHITEN: Record<'auto' | 'lighttext' | 'whiteboard', WhitenOptions> = {
  auto: { minPaper: 0.5, black: 22, white: 240, saturation: 1.1 },
  // Pulls faint pencil and worn print towards black.
  lighttext: { minPaper: 0.4, black: 130, white: 240, saturation: 1 },
  whiteboard: { minPaper: 0.3, black: 70, white: 236, saturation: 1.6 },
}

/** Long side of the copy the background is estimated on. */
const BACKGROUND_SIDE = 320
/** The share of the page assumed darker than bare paper. */
const PAPER_PERCENTILE = 0.9

/** The value a share `ratio` of samples fall below, in one channel of packed pixels. */
function percentile(data: Uint8Array, channel: number, channels: number, ratio: number): number {
  const histogram = new Uint32Array(256)
  for (let i = channel; i < data.length; i += channels) histogram[data[i]] += 1
  let remaining = (data.length / channels) * ratio
  for (let value = 0; value < 256; value++) {
    remaining -= histogram[value]
    if (remaining <= 0) return Math.max(1, value)
  }
  return 255
}

/** Levels and saturation in one pass over RGBA pixels, in place. */
export function stretchLevels(
  data: Uint8ClampedArray,
  { black, white, saturation }: Pick<WhitenOptions, 'black' | 'white' | 'saturation'>,
): void {
  const levels = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) levels[v] = ((v - black) * 255) / (white - black)
  for (let i = 0; i < data.length; i += 4) {
    const r = levels[data[i]]
    const g = levels[data[i + 1]]
    const b = levels[data[i + 2]]
    const grey = 0.299 * r + 0.587 * g + 0.114 * b
    data[i] = grey + (r - grey) * saturation
    data[i + 1] = grey + (g - grey) * saturation
    data[i + 2] = grey + (b - grey) * saturation
  }
}

/**
 * Evens out lighting: estimates the bare page and divides by it, which turns
 * shadows and dull or tinted paper white. Only brightness is estimated locally;
 * the paper's colour is taken from the whole page, so coloured areas keep their hue.
 */
function whiten(cv: OpenCvModule, src: CvMat, options: WhitenOptions): RawImage {
  const rgb = new cv.Mat()
  const small = new cv.Mat()
  const shade = new cv.Mat()
  const pictures = new cv.Mat()
  const paper = new cv.Mat()
  const background = new cv.Mat()
  const result = new cv.Mat()
  const textKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(13, 13))
  const edgeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9))
  try {
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB)

    const scale = Math.min(1, BACKGROUND_SIDE / Math.max(src.cols, src.rows))
    const smallSize = new cv.Size(
      Math.max(1, Math.round(src.cols * scale)),
      Math.max(1, Math.round(src.rows * scale)),
    )
    cv.resize(rgb, small, smallSize, 0, 0, cv.INTER_AREA)
    // Taking the brightest nearby pixel erases text; the median then removes
    // the blocky edges that leaves.
    cv.dilate(small, small, textKernel)
    cv.medianBlur(small, small, 21)
    cv.cvtColor(small, shade, cv.COLOR_RGB2GRAY)

    // A photo or dark panel would be bleached if it were taken for badly lit
    // paper, so guess the paper behind it from what surrounds it.
    const white = percentile(shade.data, 0, 1, PAPER_PERCENTILE)
    cv.threshold(shade, pictures, white * options.minPaper, 255, cv.THRESH_BINARY_INV)
    cv.dilate(pictures, pictures, edgeKernel)
    cv.inpaint(shade, pictures, paper, 5, cv.INPAINT_TELEA)
    cv.GaussianBlur(paper, paper, new cv.Size(21, 21), 0)

    const pixels = small.data
    const brightness = paper.data
    const tint = [0, 1, 2].map((c) => percentile(pixels, c, 3, PAPER_PERCENTILE) / white)
    for (let i = 0; i < brightness.length; i++) {
      for (let c = 0; c < 3; c++) {
        pixels[i * 3 + c] = Math.max(1, Math.min(255, brightness[i] * tint[c]))
      }
    }
    cv.resize(small, background, new cv.Size(src.cols, src.rows), 0, 0, cv.INTER_LINEAR)

    cv.divide(rgb, background, rgb, 255)
    cv.cvtColor(rgb, result, cv.COLOR_RGB2RGBA)
    const output = toRaw(result)
    stretchLevels(output.data, options)
    return output
  } finally {
    rgb.delete()
    small.delete()
    shade.delete()
    pictures.delete()
    paper.delete()
    background.delete()
    result.delete()
    textKernel.delete()
    edgeKernel.delete()
  }
}

function threshold(cv: OpenCvModule, src: CvMat, divisor: number, C: number): RawImage {
  const gray = new cv.Mat()
  const binary = new cv.Mat()
  const rgba = new cv.Mat()
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.adaptiveThreshold(
      gray,
      binary,
      255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY,
      thresholdBlockSize(gray, divisor),
      C,
    )
    cv.cvtColor(binary, rgba, cv.COLOR_GRAY2RGBA)
    return toRaw(rgba)
  } finally {
    gray.delete()
    binary.delete()
    rgba.delete()
  }
}

function grayscale(cv: OpenCvModule, src: CvMat): RawImage {
  const gray = new cv.Mat()
  const rgba = new cv.Mat()
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.cvtColor(gray, rgba, cv.COLOR_GRAY2RGBA)
    return toRaw(rgba)
  } finally {
    gray.delete()
    rgba.delete()
  }
}

function applyMode(
  cv: OpenCvModule,
  image: RawImage,
  mode: Exclude<FilterMode, 'color'>,
): RawImage {
  const src = toMat(cv, image)
  try {
    switch (mode) {
      case 'grayscale':
        return grayscale(cv, src)
      case 'blackwhite':
        return threshold(cv, src, 128, 8)
      case 'auto':
      case 'lighttext':
      case 'whiteboard':
        return whiten(cv, src, WHITEN[mode])
    }
  } finally {
    src.delete()
  }
}

/** Contrast stretch around mid-grey plus a brightness offset, in place. */
export function adjustBrightnessContrast(
  data: Uint8ClampedArray,
  brightness: number,
  contrast: number,
): void {
  const factor = (259 * (contrast + 255)) / (255 * (259 - contrast))
  for (let i = 0; i < data.length; i += 4) {
    // Uint8ClampedArray rounds and clamps to 0–255 on assignment.
    data[i] = factor * (data[i] - 128) + 128 + brightness
    data[i + 1] = factor * (data[i + 1] - 128) + 128 + brightness
    data[i + 2] = factor * (data[i + 2] - 128) + 128 + brightness
  }
}

/** "Color" with only brightness or contrast needs no OpenCV at all. */
export function filterImage(
  cv: OpenCvModule | null,
  image: RawImage,
  options: FilterOptions,
): RawImage {
  const result = options.mode === 'color' ? image : applyMode(requireCv(cv), image, options.mode)
  if (options.brightness !== 0 || options.contrast !== 0) {
    adjustBrightnessContrast(result.data, options.brightness, options.contrast)
  }
  return result
}

/** Fills the pixels where `mask` is white from what surrounds them. */
export function inpaint(cv: OpenCvModule, image: RawImage, mask: RawImage): RawImage {
  const src = toMat(cv, image)
  const maskRgba = toMat(cv, mask)
  const rgb = new cv.Mat()
  const maskGray = new cv.Mat()
  const filled = new cv.Mat()
  const result = new cv.Mat()
  try {
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB)
    cv.cvtColor(maskRgba, maskGray, cv.COLOR_RGBA2GRAY)
    cv.threshold(maskGray, maskGray, 0, 255, cv.THRESH_BINARY)
    cv.inpaint(rgb, maskGray, filled, INPAINT_RADIUS, cv.INPAINT_TELEA)
    cv.cvtColor(filled, result, cv.COLOR_RGB2RGBA)
    return toRaw(result)
  } finally {
    src.delete()
    maskRgba.delete()
    rgb.delete()
    maskGray.delete()
    filled.delete()
    result.delete()
  }
}

export interface OpResult {
  result: unknown
  transfer: Transferable[]
}

export function runOp(cv: OpenCvModule | null, request: CvOpRequest): OpResult {
  switch (request.type) {
    case 'detect':
      return { result: detectQuad(requireCv(cv), request.image), transfer: [] }
    case 'warp': {
      const output = warpQuad(requireCv(cv), request.image, request.corners)
      return { result: output, transfer: [output.data.buffer] }
    }
    case 'filter': {
      const output = filterImage(cv, request.image, request.options)
      return { result: output, transfer: [output.data.buffer] }
    }
    case 'inpaint': {
      const output = inpaint(requireCv(cv), request.image, request.mask)
      return { result: output, transfer: [output.data.buffer] }
    }
  }
}
