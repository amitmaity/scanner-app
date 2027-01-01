/** Decides when a page seen by the camera has been held still long enough to photograph. */
import type { Point } from '../types'
import { distance } from './geometry'

/** Frames in a row the outline has to stay put. At ~5 checks a second, about a second. */
export const STEADY_FRAMES = 6
/** Corner movement, as a share of the frame's diagonal, still counted as steady. */
const STEADY_TOLERANCE = 0.02
/** Movement that means a different page (or the same one re-placed) is in view. */
const NEW_PAGE_TOLERANCE = 0.12
/** Checks without an outline after which the photographed page counts as gone. */
const GONE_FRAMES = 3

function movement(a: Point[], b: Point[], diagonal: number): number {
  return Math.max(...a.map((p, i) => distance(p, b[i]))) / diagonal
}

export interface AutoCapture {
  /** Feeds one check's result. Returns true when it's time to take the photo. */
  update(corners: Point[] | null, frame: { width: number; height: number }): boolean
  /** How close the current outline is to being captured, 0–1. */
  progress(): number
  /** Records that a photo was taken, so the same page isn't captured again. */
  captured(): void
  reset(): void
}

export function createAutoCapture(): AutoCapture {
  let previous: Point[] | null = null
  let steady = 0
  let missing = 0
  /** Outline of the page just photographed, until it is moved or replaced. */
  let done: Point[] | null = null

  return {
    update(corners, { width, height }) {
      const diagonal = Math.hypot(width, height)
      if (!corners) {
        steady = 0
        previous = null
        missing += 1
        if (missing >= GONE_FRAMES) done = null
        return false
      }
      missing = 0

      if (done) {
        if (movement(done, corners, diagonal) < NEW_PAGE_TOLERANCE) {
          steady = 0
          previous = corners
          return false
        }
        done = null
      }

      const still = previous !== null && movement(previous, corners, diagonal) < STEADY_TOLERANCE
      steady = still ? steady + 1 : 0
      previous = corners
      return steady >= STEADY_FRAMES
    },
    progress: () => Math.min(1, steady / STEADY_FRAMES),
    captured() {
      done = previous
      steady = 0
    },
    reset() {
      previous = null
      done = null
      steady = 0
      missing = 0
    },
  }
}
