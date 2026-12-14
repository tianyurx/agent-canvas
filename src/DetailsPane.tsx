import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isTauri } from '@tauri-apps/api/core'

const key = 'canvas.details.width.v1'

function initialWidth() {
  try {
    const value = isTauri() && Number(localStorage.getItem(key))
    return value && Number.isFinite(value) && value > 0 ? value : null
  } catch { return null }
}

function bounds(sidebarOpen: boolean) {
  const style = getComputedStyle(document.documentElement)
  const standard = parseInt(style.getPropertyValue('--inspector'))
  const sidebar = sidebarOpen ? parseInt(style.getPropertyValue('--sidebar')) : 0
  const min = Math.min(286, standard)
  return { standard, min, max: Math.max(min, window.innerWidth - sidebar - 365) }
}

// Keep the preferred width when resizing a small window or hiding the inspector.
export function DetailsPane({ children, sidebarOpen }: { children: ReactNode; sidebarOpen: boolean }) {
  const [preferred, setPreferred] = useState(initialWidth)
  const [limits, setLimits] = useState(() => bounds(sidebarOpen))
  const drag = useRef<{ x: number; width: number; id: number } | null>(null)
  const { standard, min, max } = limits
  const clamp = (n: number) => Math.round(Math.max(min, Math.min(max, n)))
  const width = clamp(preferred ?? standard)
  useLayoutEffect(() => {
    const resize = () => setLimits(bounds(sidebarOpen))
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [sidebarOpen])
  useEffect(() => {
    if (!isTauri()) return
    const timer = setTimeout(() => {
      try {
        if (preferred == null) localStorage.removeItem(key)
        else localStorage.setItem(key, String(preferred))
      } catch { /* An unavailable store should not block live resizing. */ }
    }, 120)
    return () => clearTimeout(timer)
  }, [preferred])
  if (!children) return null
  return <div className="details-pane" style={{ width }}>
    <div className="pane-divider" role="separator" tabIndex={0} aria-label="Resize details" aria-orientation="vertical"
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={width + ' pixels'}
      title="Drag to resize · Double-click to reset"
      onDoubleClick={() => setPreferred(null)}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, width, id: e.pointerId }
      }}
      onPointerMove={e => {
        const start = drag.current
        if (start?.id === e.pointerId) setPreferred(clamp(start.width + start.x - e.clientX))
      }}
      onLostPointerCapture={() => { drag.current = null }}
      onKeyDown={e => {
        const step = e.shiftKey ? 48 : 16
        if (e.key === 'ArrowLeft') setPreferred(clamp(width + step))
        else if (e.key === 'ArrowRight') setPreferred(clamp(width - step))
        else if (e.key === 'Home') setPreferred(min)
        else if (e.key === 'End') setPreferred(max)
        else if (e.key === 'Enter') setPreferred(null)
        else return
        e.preventDefault()
      }} />
    {children}
  </div>
}
