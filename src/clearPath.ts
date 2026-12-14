import { CARD_HEIGHT, CARD_WIDTH, type CardIndex, type Point } from './cardGeometry.ts'

export function indexedPath(positions: ReadonlyMap<string, Point>, cards: CardIndex, from: string, to: string, lane = 0) {
  const a = positions.get(from)!, b = positions.get(to)!
  return clearPath(a, b, cards.obstacles(from, to, a, b), lane)
}

// An elbow between facing sides can cross a row of unrelated cards after a drag.
// Try the middle first, then the free strips next to cards. Stop at the first
// clear path. Overlapping endpoints are left to the existing outside routes.
export function clearPath(source: Point, target: Point, cards: readonly Point[], lane = 0) {
  const vertical = Math.abs(source.x - target.x) < CARD_WIDTH + 12
  const along = vertical ? CARD_HEIGHT : CARD_WIDTH
  const across = vertical ? CARD_WIDTH : CARD_HEIGHT
  const swap = (p: Point) => vertical ? { x: p.y, y: p.x } : p
  const a = swap(source)
  const b = swap(target)
  const direction = a.x < b.x ? 1 : -1
  const gap = Math.abs(b.x - a.x) - along
  if (gap < 8) return
  const start = a.x + (direction > 0 ? along : 0)
  const end = b.x + (direction < 0 ? along : 0)
  const y = a.y + across / 2 + lane
  const z = b.y + across / 2 + lane
  const offset = direction * Math.min(18, gap / 2)
  const near = start + offset
  const far = end - offset
  const middle = (start + end) / 2
  const obstacles = cards.map(swap).filter(p => p.x + along + 5 > Math.min(start,end) && p.x - 5 < Math.max(start,end))
  const clear = (x1: number, y1: number, x2: number, y2: number) =>
    !obstacles.some(p => p.x < Math.max(x1,x2) + 5 && p.x + along > Math.min(x1,x2) - 5
      && p.y < Math.max(y1,y2) + 5 && p.y + across > Math.min(y1,y2) - 5)
  const path = (...pairs: [number, number][]) => pairs.map(([x,y]) => swap({x,y}))
  for (const x of [middle, near, far]) {
    if (clear(start,y,x,y) && clear(x,y,x,z) && clear(x,z,end,z)) {
      return path([start,y], [x,y], [x,z], [end,z])
    }
  }
  if (!clear(start,y,near,y) || !clear(far,z,end,z)) return
  const center = (y + z) / 2
  const lanes = new Set(obstacles.flatMap(p => [p.y - 10, p.y + across + 10]))
  const choices = [...lanes].filter(v => v >= Math.min(y,z) - across && v <= Math.max(y,z) + across)
    .sort((u,v) => Math.abs(u-center) - Math.abs(v-center))
  for (const v of choices) {
    if (clear(near,y,near,v) && clear(near,v,far,v) && clear(far,v,far,z)) {
      return path([start,y], [near,y], [near,v], [far,v], [far,z], [end,z])
    }
  }
}

export function roundedPath(points: Point[]) {
  let path = 'M ' + points[0].x + ',' + points[0].y
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]
    const approach = (n: number) => {
      const dx = points[n].x - p.x
      const dy = points[n].y - p.y
      const scale = Math.min(0.5, 5 / (Math.abs(dx) + Math.abs(dy) || 1))
      return ' ' + (p.x + dx * scale) + ',' + (p.y + dy * scale)
    }
    path += ' L' + approach(i-1) + ' Q ' + p.x + ',' + p.y + approach(i+1)
  }
  const last = points[points.length - 1]
  return path + ' L ' + last.x + ',' + last.y
}
