import { boxToRect, getBoundsOfBoxes, type Box, type XYPosition } from '@xyflow/system'
import RBush, { type BBox } from 'rbush'

export const CARD_WIDTH = 244
export const CARD_HEIGHT = 82
export type Point = XYPosition

// Layout coordinates are available before React Flow measures newly expanded nodes.
export function cardBounds(points: Iterable<Point>) {
  let bounds: Box | undefined
  for (const { x, y } of points) {
    const card = { x, y, x2: x + CARD_WIDTH, y2: y + CARD_HEIGHT }
    bounds = bounds ? getBoundsOfBoxes(bounds, card) : card
  }
  return bounds ? boxToRect(bounds) : { x: 0, y: 0, width: 0, height: 0 }
}

type Card = BBox & { key: string; order: number }
const box = (key: string, { x, y }: Point, order: number): Card =>
  ({ key, order, minX: x, minY: y, maxX: x + CARD_WIDTH, maxY: y + CARD_HEIGHT })

// RBush includes touching edges. A shared border or exact gutter is legal on
// the canvas. Use the same strict test for cards, badge margins and curve samples.
export class CardIndex {
  private readonly tree = new RBush<Card>()
  private size: number

  constructor(positions: ReadonlyMap<string, Point>) {
    this.size = positions.size
    this.tree.load(Array.from(positions, ([key, p], i) => box(key, p, i)))
  }

  add(key: string, point: Point) {
    this.tree.insert(box(key, point, this.size++))
  }

  // clearPath explores at most one card beyond each endpoint. Restore input
  // order because equally close detours must not depend on R-tree traversal.
  obstacles(from: string, to: string, a: Point, b: Point) {
    return this.tree.search({
      minX: Math.min(a.x, b.x) - CARD_WIDTH, maxX: Math.max(a.x, b.x) + 2 * CARD_WIDTH,
      minY: Math.min(a.y, b.y) - CARD_HEIGHT, maxY: Math.max(a.y, b.y) + 2 * CARD_HEIGHT,
    }).filter(c => c.key !== from && c.key !== to)
      .sort((a, b) => a.order - b.order).map(c => ({ x: c.minX, y: c.minY }))
  }

  hits(minX: number, minY: number, maxX: number, maxY: number, except?: string) {
    return this.tree.search({ minX, minY, maxX, maxY }).some(card =>
      card.key !== except && card.minX < maxX && card.maxX > minX && card.minY < maxY && card.maxY > minY)
  }

  overlaps(key: string, { x, y }: Point, gapX = 0, gapY = 0) {
    return this.hits(x - gapX, y - gapY, x + CARD_WIDTH + gapX, y + CARD_HEIGHT + gapY, key)
  }
}
