/** The slice of the OpenCV.js API this app uses. */
export interface OpenCvModule {
  Mat: new (...args: unknown[]) => CvMat
  MatVector: new () => CvMatVector
  Size: new (w: number, h: number) => unknown
  Scalar: new (...args: number[]) => unknown
  matFromImageData: (image: { width: number; height: number; data: ArrayLike<number> }) => CvMat
  matFromArray: (rows: number, cols: number, type: number, array: number[]) => CvMat
  cvtColor: (src: CvMat, dst: CvMat, code: number) => void
  GaussianBlur: (src: CvMat, dst: CvMat, ksize: unknown, sigmaX: number) => void
  Canny: (src: CvMat, dst: CvMat, threshold1: number, threshold2: number) => void
  findContours: (
    image: CvMat,
    contours: CvMatVector,
    hierarchy: CvMat,
    mode: number,
    method: number,
  ) => void
  contourArea: (contour: CvMat) => number
  arcLength: (curve: CvMat, closed: boolean) => number
  approxPolyDP: (curve: CvMat, approxCurve: CvMat, epsilon: number, closed: boolean) => void
  convexHull: (points: CvMat, hull: CvMat) => void
  getStructuringElement: (shape: number, ksize: unknown) => CvMat
  dilate: (src: CvMat, dst: CvMat, kernel: CvMat) => void
  medianBlur: (src: CvMat, dst: CvMat, ksize: number) => void
  threshold: (src: CvMat, dst: CvMat, thresh: number, maxValue: number, type: number) => number
  resize: (
    src: CvMat,
    dst: CvMat,
    dsize: unknown,
    fx: number,
    fy: number,
    interpolation: number,
  ) => void
  split: (src: CvMat, channels: CvMatVector) => void
  max: (src1: CvMat, src2: CvMat, dst: CvMat) => void
  /** `scale * src1 / src2` for each channel. */
  divide: (src1: CvMat, src2: CvMat, dst: CvMat, scale: number) => void
  inpaint: (src: CvMat, mask: CvMat, dst: CvMat, radius: number, flags: number) => void
  getPerspectiveTransform: (src: CvMat, dst: CvMat) => CvMat
  warpPerspective: (
    src: CvMat,
    dst: CvMat,
    M: CvMat,
    dsize: unknown,
    flags?: number,
    borderMode?: number,
    borderValue?: unknown,
  ) => void
  adaptiveThreshold: (
    src: CvMat,
    dst: CvMat,
    maxValue: number,
    adaptiveMethod: number,
    thresholdType: number,
    blockSize: number,
    C: number,
  ) => void
  /** Turns a thrown C++ exception pointer into its message. */
  exceptionFromPtr?: (ptr: number) => { msg: string }
  COLOR_RGBA2GRAY: number
  COLOR_GRAY2RGBA: number
  COLOR_RGBA2RGB: number
  COLOR_RGB2RGBA: number
  COLOR_RGB2GRAY: number
  CV_32FC2: number
  RETR_LIST: number
  CHAIN_APPROX_SIMPLE: number
  INTER_LINEAR: number
  INTER_AREA: number
  BORDER_CONSTANT: number
  ADAPTIVE_THRESH_GAUSSIAN_C: number
  THRESH_BINARY: number
  THRESH_BINARY_INV: number
  THRESH_OTSU: number
  MORPH_RECT: number
  INPAINT_TELEA: number
  onRuntimeInitialized?: () => void
}

export interface CvMat {
  rows: number
  cols: number
  data: Uint8Array
  data32S: Int32Array
  copyTo: (dst: CvMat) => void
  delete: () => void
}

export interface CvMatVector {
  size: () => number
  get: (index: number) => CvMat
  delete: () => void
}
