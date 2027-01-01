import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { ERROR_MESSAGES } from '../lib/errors'
import { quarterTurns, rotateUnitPoint } from '../lib/geometry'
import { get2d } from '../lib/image'
import { applyStrokes, drawStroke } from '../lib/strokes'
import type { MarkupSession } from '../state/store'
import type { Point, Stroke, StrokeTool } from '../types'
import { Icon, type IconName } from './Icon'

interface MarkupEditorProps {
  session: MarkupSession
  isProcessing: boolean
  onSave: (strokes: Stroke[]) => void
  onCancel: () => void
}

interface ToolConfig {
  id: StrokeTool
  label: string
  icon: IconName
  colors: { value: string; label: string }[]
  /** Brush size range, as fractions of the page's long side. */
  min: number
  max: number
  initial: number
}

const TOOLS: ToolConfig[] = [
  {
    id: 'erase',
    label: 'Clean up',
    icon: 'erase',
    colors: [],
    min: 0.008,
    max: 0.08,
    initial: 0.03,
  },
  {
    id: 'pen',
    label: 'Pen',
    icon: 'markup',
    colors: [
      { value: '#111827', label: 'Black' },
      { value: '#1d4ed8', label: 'Blue' },
      { value: '#dc2626', label: 'Red' },
      { value: '#15803d', label: 'Green' },
    ],
    min: 0.0015,
    max: 0.015,
    initial: 0.004,
  },
  {
    id: 'highlighter',
    label: 'Highlighter',
    icon: 'highlighter',
    colors: [
      { value: '#fde047', label: 'Yellow' },
      { value: '#86efac', label: 'Green' },
      { value: '#f9a8d4', label: 'Pink' },
      { value: '#93c5fd', label: 'Blue' },
    ],
    min: 0.008,
    max: 0.05,
    initial: 0.022,
  },
]

/** Shown over the area being brushed until its fill is ready. */
const ERASE_PREVIEW_COLOR = 'rgba(59, 130, 246, 0.45)'
/** Points closer than this (as a fraction of the page) add nothing visible. */
const MIN_POINT_DISTANCE = 0.0015

export function MarkupEditor({ session, isProcessing, onSave, onCancel }: MarkupEditorProps) {
  const { base, rotation } = session
  const [toolId, setToolId] = useState<StrokeTool>('erase')
  const [colors, setColors] = useState<Record<StrokeTool, string>>({
    erase: ERASE_PREVIEW_COLOR,
    pen: TOOLS[1].colors[0].value,
    highlighter: TOOLS[2].colors[0].value,
  })
  const [sizes, setSizes] = useState<Record<StrokeTool, number>>({
    erase: TOOLS[0].initial,
    pen: TOOLS[1].initial,
    highlighter: TOOLS[2].initial,
  })
  const [strokes, setStrokes] = useState<Stroke[]>(session.strokes)
  const [undone, setUndone] = useState<Stroke[]>([])
  const [error, setError] = useState<string | null>(null)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef(strokes)
  const draftRef = useRef<Stroke | null>(null)
  /** The page with `appliedRef` strokes drawn into it. */
  const composedRef = useRef<HTMLCanvasElement | null>(null)
  const appliedRef = useRef<Stroke[]>([])
  /** Fills take a moment, so updates are worked through one at a time. */
  const workRef = useRef<Promise<void>>(Promise.resolve())

  const tool = TOOLS.find((t) => t.id === toolId) ?? TOOLS[0]
  const turns = quarterTurns(rotation)
  const sideways = turns % 2 === 1
  const width = sideways ? base.height : base.width
  const height = sideways ? base.width : base.height

  /** Draws the page, then any strokes not worked into it yet. */
  const paint = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = get2d(canvas)
    ctx.save()
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate((-turns * Math.PI) / 2)
    ctx.translate(-base.width / 2, -base.height / 2)
    ctx.drawImage(composedRef.current ?? base, 0, 0)
    const applied = appliedRef.current
    const waiting = strokesRef.current.filter((stroke) => !applied.includes(stroke))
    for (const stroke of draftRef.current ? [...waiting, draftRef.current] : waiting) {
      const color = stroke.tool === 'erase' ? ERASE_PREVIEW_COLOR : stroke.color
      drawStroke(ctx, { ...stroke, color }, base)
    }
    ctx.restore()
  }, [base, turns])

  useEffect(() => {
    strokesRef.current = strokes
    paint()
    // Always from the clean page: undo can't take paint off, and neighbouring
    // cleanup strokes have to be filled together.
    workRef.current = workRef.current.then(async () => {
      if (strokesRef.current !== strokes) return
      try {
        composedRef.current = await applyStrokes(base, strokes)
        appliedRef.current = strokes
        paint()
      } catch {
        setError(ERROR_MESSAGES.FILTER_FAILED)
        // Back to the last version that worked, if there is one: the strokes
        // the page came with must not be lost.
        if (composedRef.current) setStrokes(appliedRef.current)
      }
    })
  }, [strokes, base, paint])

  const undo = useCallback(() => {
    const last = strokes.at(-1)
    if (!last) return
    setStrokes(strokes.slice(0, -1))
    setUndone([...undone, last])
  }, [strokes, undone])

  const redo = useCallback(() => {
    const last = undone.at(-1)
    if (!last) return
    setStrokes([...strokes, last])
    setUndone(undone.slice(0, -1))
  }, [strokes, undone])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || isProcessing) return
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [undo, redo, isProcessing])

  /** Where the pointer is on the page itself, whichever way it's turned. */
  const pagePoint = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect()
    const onScreen = {
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - box.top) / box.height,
    }
    return rotateUnitPoint(onScreen, -rotation)
  }

  const startStroke = (e: PointerEvent<HTMLCanvasElement>) => {
    if (isProcessing || !e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setError(null)
    draftRef.current = {
      tool: toolId,
      color: colors[toolId],
      size: sizes[toolId],
      points: [pagePoint(e)],
    }
    paint()
  }

  const continueStroke = (e: PointerEvent<HTMLCanvasElement>) => {
    const draft = draftRef.current
    if (!draft) return
    const point = pagePoint(e)
    const last = draft.points[draft.points.length - 1]
    if (Math.hypot(point.x - last.x, point.y - last.y) < MIN_POINT_DISTANCE) return
    draft.points.push(point)
    paint()
  }

  const finishStroke = () => {
    const draft = draftRef.current
    if (!draft) return
    draftRef.current = null
    setStrokes((current) => [...current, draft])
    setUndone([])
  }

  const hasChanges =
    strokes !== session.strokes && !(strokes.length === 0 && session.strokes.length === 0)

  const cancel = () => {
    if (hasChanges && !confirm('Discard your changes to this page?')) return
    onCancel()
  }

  return (
    <div className="markup-screen">
      <div className="enhance-header">
        <button type="button" className="btn btn-ghost" onClick={cancel} disabled={isProcessing}>
          Cancel
        </button>
        <div className="markup-history">
          <button
            type="button"
            className="btn btn-icon btn-clear"
            onClick={undo}
            disabled={strokes.length === 0 || isProcessing}
            aria-label="Undo"
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            className="btn btn-icon btn-clear"
            onClick={redo}
            disabled={undone.length === 0 || isProcessing}
            aria-label="Redo"
          >
            <Icon name="redo" />
          </button>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onSave(strokes)}
          disabled={!hasChanges || isProcessing}
        >
          {isProcessing ? 'Saving…' : 'Save'}
        </button>
      </div>

      <div className="markup-stage">
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          className="markup-canvas"
          onPointerDown={startStroke}
          onPointerMove={continueStroke}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          aria-label="Page. Draw on it with the selected tool"
        />
        {isProcessing && (
          <div className="preview-loading" role="status" aria-label="Saving">
            <div className="spinner" />
          </div>
        )}
      </div>

      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}

      <div className="markup-options">
        {tool.colors.length > 0 ? (
          <div className="swatches" role="radiogroup" aria-label="Colour">
            {tool.colors.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={colors[toolId] === value}
                aria-label={label}
                className={`swatch ${colors[toolId] === value ? 'active' : ''}`}
                style={{ backgroundColor: value }}
                onClick={() => setColors({ ...colors, [toolId]: value })}
              />
            ))}
          </div>
        ) : (
          <p className="hint">Brush over stains, holes or marks to remove them.</p>
        )}
        <label className="markup-size">
          <span>Size</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(((sizes[toolId] - tool.min) / (tool.max - tool.min)) * 100)}
            onChange={(e) =>
              setSizes({
                ...sizes,
                [toolId]: tool.min + (Number(e.target.value) / 100) * (tool.max - tool.min),
              })
            }
          />
        </label>
      </div>

      <div className="tool-row" role="radiogroup" aria-label="Tool">
        {TOOLS.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={toolId === id}
            className={`tool ${toolId === id ? 'active' : ''}`}
            onClick={() => setToolId(id)}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
