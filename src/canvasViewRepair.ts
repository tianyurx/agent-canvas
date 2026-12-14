import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { getViewportForBounds, useReactFlow, useUpdateNodeInternals, type Viewport } from '@xyflow/react'
import { cardBounds, type CardIndex } from './cardGeometry'
import { CARD_HEIGHT, CARD_WIDTH, preservePositions, type PlacedItem, type Point } from './layout'

type Action = 'fit' | 'layout' | 'undo'
type Inspection = { drawn:number; overlap:boolean; available: boolean; nodes: number; edges: number; offscreen: number; moved: number; canUndo: boolean }
type Controller = { inspect(): Inspection; repair(action: Action): boolean; revision(): symbol }
let current: Controller | undefined

export function inspectView(): Inspection {
  return current?.inspect() ?? { drawn:0, overlap:false, available: false, nodes: 0, edges: 0, offscreen: 0, moved: 0, canUndo: false }
}

export function viewRevision(): unknown {
  return current?.revision()
}

export function repairView(action: Action): boolean {
  if (action !== 'fit' && action !== 'layout' && action !== 'undo') return false
  return current?.repair(action) ?? false
}

type Positions = Map<string, Point>
type Snapshot = { positions: Positions; moved: Positions; viewport: Viewport }

export function useViewRepair({
  canvas, pointerDrag, items, edges, generation, positions, cards, moved, fitPadding, apply,
}: {
  canvas: RefObject<HTMLElement | null>
  pointerDrag: RefObject<boolean>
  items: PlacedItem[]
  edges: { id: string }[]
  generation: number
  positions: Positions
  cards: CardIndex
  moved: Positions
  fitPadding: number
  apply(positions: Positions, moved: Positions): void
}) {
  const flow = useReactFlow()
  const updateInternals = useUpdateNodeInternals()
  const undo = useRef<Snapshot | null>(null)
  const revision = useRef(Symbol())
  const invalidate = useCallback(() => {
    undo.current = null
    revision.current = Symbol()
  }, [])

  // Polls rebuild the arrays. Only structural changes, manual edits and
  // navigation should invalidate a recommendation or its single undo point.
  const structure = useMemo(() => JSON.stringify(items.map(item => [item.key, item.parent])), [items])
  const links = useMemo(() => JSON.stringify(edges.map(edge => edge.id).sort()), [edges])
  useLayoutEffect(invalidate, [invalidate, structure, links, generation])

  useLayoutEffect(() => {
    const available = () => Boolean(canvas.current?.clientWidth && canvas.current.clientHeight
      && flow.viewportInitialized && positions.size && !pointerDrag.current)
    const controller: Controller = {
      revision: () => revision.current,
      inspect() {
        const area = canvas.current
        const { x, y, zoom } = flow.getViewport()
        let offscreen = 0
        let manual = 0
        let overlap = false
        for (const [id, point] of positions) {
          if (moved.has(id)) manual++
          overlap ||= cards.overlaps(id, point)
          const left = x + point.x * zoom
          const top = y + point.y * zoom
          if (area && (left >= area.clientWidth || top >= area.clientHeight
            || left + CARD_WIDTH * zoom <= 0 || top + CARD_HEIGHT * zoom <= 0)) offscreen++
        }
        const drawn=area?.querySelectorAll('.react-flow__edge .react-flow__edge-path[d]:not([d=""])').length??0
        return { drawn, overlap, available: available(), nodes: positions.size, edges: edges.length,
          offscreen, moved: manual, canUndo: available() && Boolean(undo.current) }
      },
      repair(action) {
        const area = canvas.current
        if (!area || !available()) return false
        if (action === 'undo') {
          const prior = undo.current
          if (!prior) return false
          invalidate()
          apply(prior.positions, prior.moved)
          void flow.setViewport(prior.viewport)
          return true
        }

        // Calculate the fit against the intended positions in the same turn.
        // Waiting a frame for XYFlow could override a later drag or navigation.
        const next = action === 'layout' ? preservePositions(items, new Map()) : positions
        const viewport = getViewportForBounds(cardBounds(next.values()),
          area.clientWidth, area.clientHeight, 0.18, 1.06, fitPadding)
        undo.current = { positions, moved, viewport: flow.getViewport() }
        revision.current = Symbol()
        if (action === 'layout') apply(next, new Map())
        // Refresh handles without discarding manual positions on a simple fit.
        // XYFlow uses the supplied IDs in attribute selectors.
        updateInternals([...next.keys()].filter(id => !/["\\\r\n\f]/.test(id)))
        void flow.setViewport(viewport)
        return true
      },
    }
    current = controller
    return () => { if (current === controller) current = undefined }
  })
  return invalidate
}
