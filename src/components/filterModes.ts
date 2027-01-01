import type { FilterMode } from '../types'

export const FILTER_MODES: { id: FilterMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'color', label: 'Original' },
  { id: 'lighttext', label: 'Light text' },
  { id: 'whiteboard', label: 'Whiteboard' },
  { id: 'grayscale', label: 'Gray' },
  { id: 'blackwhite', label: 'B&W' },
]
