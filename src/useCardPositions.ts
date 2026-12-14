import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Point } from './cardGeometry'

type Positions = Map<string, Point>
const storageKey = 'canvas.card-positions.v1'
function savedViews(): Map<string,[string,Point][]> {
  return new Map(JSON.parse(localStorage.getItem(storageKey) ?? '[]'))
}

function load(scope:string):Positions {
  try {
    const entries = savedViews().get(scope) ?? []
    return new Map(entries.filter(([id,p])=>typeof id==='string' && id.length<=1024 &&
      Number.isFinite(p?.x) && Number.isFinite(p?.y) && Math.abs(p.x)<1e6 && Math.abs(p.y)<1e6))
  } catch { return new Map() }
}

// Remember manual offsets per workspace or board. Never use the search text as a storage key.
export function useCardPositions(viewKey:string, overview:boolean) {
  const [scope] = useState(()=>{
    try {
      const [workspace,,,,,,,,board]=JSON.parse(viewKey)
      return JSON.stringify([overview,workspace,board])
    } catch { return JSON.stringify([overview]) }
  })
  const [moved,setMoved] = useState<Positions>(()=>load(scope))
  const latest = useRef(moved)
  const saved = useRef(moved)
  useLayoutEffect(()=>{ latest.current=moved },[moved])
  const flush=useCallback(()=>{
    if(saved.current===latest.current) return
    try {
      const views=savedViews()
      views.delete(scope)
      if(latest.current.size) views.set(scope,[...latest.current].slice(-256))
      localStorage.setItem(storageKey,JSON.stringify([...views].slice(-24)))
      saved.current=latest.current
    } catch { /* A restricted WebView can still hold positions in memory. */ }
  },[scope])
  useEffect(()=>{
    const timer=setTimeout(flush,300)
    return ()=>clearTimeout(timer)
  },[flush,moved])
  useEffect(()=>{
    window.addEventListener('pagehide',flush)
    return ()=>{window.removeEventListener('pagehide',flush); flush()}
  },[flush])
  return [moved,setMoved] as const
}
