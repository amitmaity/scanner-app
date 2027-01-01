/** Line icons on a 24px grid, drawn with the current text colour. */
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  forward: 'M9 5l7 7-7 7',
  add: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l4.5 4.5',
  settings:
    'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 19.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  import: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M4 16v4h16v-4',
  export: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M4 14v6h16v-6',
  crop: 'M7 3v14h14M3 7h14v14',
  rotate: 'M4 9h10a5 5 0 010 10H9M8 5L4 9l4 4',
  filter: 'M9 14.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM15 20.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11z',
  markup: 'M4 20l1-4L16.5 4.5l3 3L8 19zM14 7l3 3',
  highlighter: 'M9 14l-2 2v3h3l2-2M9 14l7-9 4 3-8 9zM4 21h16',
  erase: 'M8.5 19.5L4 15l9.5-10 6 6-8 8.5zM9 10l5.5 5.5M8.5 19.5H20',
  text: 'M5 7V4.5h14V7M12 4.5v15M9 19.5h6',
  delete: 'M4 7h16M9.5 7V4h5v3M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  combine: 'M4 4h9v9H4zM11 11h9v9h-9z',
  rename: 'M4 20h16M5 16l1-3.5L15.5 3l2.5 2.5L8.5 15z',
  contact:
    'M4 5h16v14H4zM9 12a2 2 0 100-4 2 2 0 000 4zM6 16c.5-1.7 1.6-2.5 3-2.5s2.5.8 3 2.5M15 9.5h3M15 13h3',
  torch: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 010 11h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 000 11h3',
  drag: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
  select: 'M4 4h16v16H4zM8 12.5l3 3 5.5-6.5',
} as const

export type IconName = keyof typeof PATHS

/** Icons made of dots need a heavier stroke to be visible. */
const DOTTED: ReadonlySet<IconName> = new Set(['more', 'drag'])

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={DOTTED.has(name) ? 3 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
