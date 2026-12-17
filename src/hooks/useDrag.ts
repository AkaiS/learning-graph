import { useCallback, useEffect, useRef } from 'react'
import type { PointerEvent } from 'react'

export type DragAxis = 'x' | 'y'

const BODY_CLASS: Record<DragAxis, string> = { x: 'lg-resizing-x', y: 'lg-resizing-y' }

// One pointer drag at a time from a resize handle. Moves and the release are read on
// window, so a drag ends even when the handle unmounts or the window loses focus. The
// body class keeps the resize cursor and blocks text selection until the drag ends.
// `stop` ends the drag as a release would, and runs on unmount, so neither the window
// listeners nor the body class outlive the drag.
export function useDrag() {
  const stopRef = useRef<(() => void) | null>(null)
  const stop = useCallback(() => stopRef.current?.(), [])

  useEffect(() => stop, [stop])

  const start = useCallback(
    (
      e: PointerEvent<HTMLElement>,
      axis: DragAxis,
      onMove: (ev: globalThis.PointerEvent) => void,
      onEnd: () => void,
    ) => {
      e.preventDefault()
      stopRef.current?.()
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
      const bodyClass = BODY_CLASS[axis]
      document.body.classList.add(bodyClass)
      const finish = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        window.removeEventListener('blur', finish)
        document.body.classList.remove(bodyClass)
        stopRef.current = null
        onEnd()
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
      window.addEventListener('blur', finish)
      stopRef.current = finish
    },
    [],
  )

  return { start, stop }
}
