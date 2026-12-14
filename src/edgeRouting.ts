import { indexedPath, roundedPath } from './clearPath.ts'
import { getOverlappingArea, type Rect } from '@xyflow/system'
import { CardIndex, CARD_HEIGHT, CARD_WIDTH, type Point } from './cardGeometry.ts'

type Cubic = readonly [Point, Point, Point, Point]
export type EdgeRoute = { path: string; labelX: number; labelY: number }
type Badge = Point & { width: number }
type Candidate = { id: string; curve: Cubic }
export type RoutingBounds = Rect

const point = (x: number, y: number): Point => ({ x, y })
const badgeHalfHeight = 11
const arrowGap = 3
const laneOffsets = [14, -16, 26, -27]
const curveBends = [12, -14, 39, -44]
const verticalShifts = [0, -84, 84, -42, 42]

function onCurve([a, b, c, d]: Cubic, t: number): Point {
  const u = 1 - t
  return point(
    u ** 3 * a.x + 3 * u ** 2 * t * b.x + 3 * u * t ** 2 * c.x + t ** 3 * d.x,
    u ** 3 * a.y + 3 * u ** 2 * t * b.y + 3 * u * t ** 2 * c.y + t ** 3 * d.y,
  )
}

function routeCandidates(source: Point, target: Point): Candidate[] {
  const routes: Candidate[] = []
  const sx = source.x + CARD_WIDTH / 2
  const sy = source.y + CARD_HEIGHT / 2
  const tx = target.x + CARD_WIDTH / 2
  const ty = target.y + CARD_HEIGHT / 2
  const east = sx < tx ? 1 : -1
  const south = sy < ty ? 1 : -1
  const horizontalGap = Math.abs(sx - tx) - CARD_WIDTH
  const verticalGap = Math.abs(sy - ty) - CARD_HEIGHT

  if (horizontalGap > 2 * arrowGap) {
    const startX = sx + east * (CARD_WIDTH / 2 + arrowGap)
    const endX = tx - east * (CARD_WIDTH / 2 + arrowGap)
    const gap = endX - startX
    laneOffsets.forEach((shift, lane) => {
      const a = point(startX, sy + shift)
      const d = point(endX, ty + shift)
      const bend = curveBends[lane]
      routes.push({ id: `horizontal:${lane}`, curve: [
        a, point(startX + gap * 0.55, a.y + bend), point(endX - gap * 0.55, d.y + bend), d,
      ] })
    })
  }
  if (verticalGap > 2 * arrowGap) {
    const startY = sy + south * (CARD_HEIGHT / 2 + arrowGap)
    const endY = ty - south * (CARD_HEIGHT / 2 + arrowGap)
    const middle = (startY + endY) / 2
    verticalShifts.forEach((shift, lane) => {
      routes.push({ id: `vertical:${lane}`, curve: [
        point(sx + shift, startY), point(sx + shift, middle),
        point(tx + shift, middle), point(tx + shift, endY),
      ] })
    })
  }

  // Outside lanes keep a link legible when its cards touch or overlap.
  for (const reach of [63, 112, 172, 252]) {
    for (const side of [1, -1]) {
      const xPad = side * (CARD_WIDTH / 2 + arrowGap)
      const yPad = side * (CARD_HEIGHT / 2 + arrowGap)
      const xLane = side > 0 ? Math.max(sx, tx) + xPad + reach : Math.min(sx, tx) + xPad - reach
      const yLane = side > 0 ? Math.max(sy, ty) + yPad + reach : Math.min(sy, ty) + yPad - reach
      const ySplit = Math.abs(sy - ty) < 26 ? 13 * side : 0
      const xSplit = Math.abs(sx - tx) < 26 ? 18 * side : 0
      const a = point(sx + xPad, sy + ySplit)
      const b = point(tx + xPad, ty - ySplit)
      const c = point(sx + xSplit, sy + yPad)
      const d = point(tx - xSplit, ty + yPad)
      routes.push(
        { id: `outside-x:${side}:${reach}`, curve: [a, point(xLane, a.y), point(xLane, b.y), b] },
        { id: `outside-y:${side}:${reach}`, curve: [c, point(c.x, yLane), point(d.x, yLane), d] },
      )
    }
  }
  return routes
}

function badgesOverlap(a: Badge, b: Badge) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 4
    && Math.abs(a.y - b.y) < 2 * badgeHalfHeight + 3
}

function cardInBounds(card: Point, bounds: RoutingBounds) {
  return getOverlappingArea({ ...card, width: CARD_WIDTH, height: CARD_HEIGHT }, bounds) > 0
}

function badgeInBounds(badge: Badge, bounds: RoutingBounds) {
  return badge.x - badge.width / 2 >= bounds.x && badge.x + badge.width / 2 <= bounds.x + bounds.width
    && badge.y - badgeHalfHeight >= bounds.y && badge.y + badgeHalfHeight <= bounds.y + bounds.height
}

export function edgeRouter(positions: ReadonlyMap<string, Point>, bounds?: RoutingBounds, cards = new CardIndex(positions)) {
  const badgeOnCard = ({ x, y, width }: Badge) =>
    cards.hits(x - width / 2 - 2, y - badgeHalfHeight - 2, x + width / 2 + 2, y + badgeHalfHeight + 2)
  const badges: Badge[] = []
  const routesByPair = new Map<string, Set<string>>()

  return (sourceKey: string, targetKey: string, badgeWidth: number): EdgeRoute => {
    const source = positions.get(sourceKey)!
    const target = positions.get(targetKey)!
    const useBounds = bounds && cardInBounds(source, bounds) && cardInBounds(target, bounds)
    const pair = JSON.stringify([sourceKey, targetKey].sort())
    const used = routesByPair.get(pair) ?? new Set<string>()
    let best: { score: number; route: Candidate; badge: Badge; obstructed: boolean } | undefined

    for (const [index, route] of routeCandidates(source, target).entries()) {
      // Index alone is a lower bound on all remaining scores. Keep the
      // first winner on ties, without testing every outside lane on a drag.
      if (best && index >= best.score) break
      const lanePenalty = used.has(route.id) ? 60 : 0
      if (best && index + lanePenalty >= best.score) continue
      let pathPenalty = 0
      for (const t of [0.16, 0.28, 0.4, 0.5, 0.6, 0.72, 0.84]) {
        const p = onCurve(route.curve, t)
        // An outside arc can fold back through one of its own endpoints.
        if (cards.hits(p.x, p.y, p.x, p.y)) pathPenalty += 9
      }
      if (best && index + lanePenalty + pathPenalty >= best.score) continue

      for (const t of [0.5, 0.37, 0.63, 0.26, 0.74]) {
        const base = index + lanePenalty + pathPenalty + 22 * Math.abs(t - 0.5)
        if (best && base >= best.score) break
        const badge = { ...onCurve(route.curve, t), width: badgeWidth }
        const cardPenalty = badgeOnCard(badge) ? 240 : 0
        const badgePenalty = badges.some(other => badgesOverlap(other, badge)) ? 160 : 0
        const clipPenalty = useBounds && !badgeInBounds(badge, bounds) ? 100 : 0
        const score = base + cardPenalty + badgePenalty + clipPenalty
        if (!best || score < best.score) best = { score, route, badge, obstructed: pathPenalty > 0 }
      }
    }

    const { route, badge, obstructed } = best!
    if (obstructed) {
      const lane = laneOffsets[used.size % laneOffsets.length]
      const detour = indexedPath(positions, cards, sourceKey, targetKey, lane)
      if (detour) {
        const segments = detour.slice(1).map((p, i) => {
          const q = detour[i]
          return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, width: badgeWidth,
            length: Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }
        })
        const label = segments.sort((a,b) => b.length - a.length).find(p =>
          (!useBounds || badgeInBounds(p, bounds)) && !badges.some(other => badgesOverlap(other,p))
          && !badgeOnCard(p))
        if (label) {
          used.add('detour:' + lane)
          routesByPair.set(pair, used)
          badges.push(label)
          return { path: roundedPath(detour), labelX: label.x, labelY: label.y }
        }
      }
    }
    used.add(route.id)
    routesByPair.set(pair, used)
    badges.push(badge)
    const [a, b, c, d] = route.curve
    return {
      path: `M ${a.x},${a.y} C ${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`,
      labelX: badge.x, labelY: badge.y,
    }
  }
}
