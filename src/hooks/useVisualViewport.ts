import { useEffect, useState } from 'react'

export interface VisualViewportBox {
  height: number
  offsetTop: number
}

// Tracks the visible viewport when a mobile soft keyboard shrinks window.visualViewport
// without shrinking window.innerHeight (notably iOS Safari, which ignores
// interactive-widget=resizes-content). Returns null when the layout viewport already
// matches or no keyboard is open, so Android Chrome and desktop use native h-dvh.
export function useVisualViewport(enabled: boolean): VisualViewportBox | null {
  const [box, setBox] = useState<VisualViewportBox | null>(null)

  useEffect(() => {
    if (!enabled || !window.visualViewport) {
      // oxlint-disable-next-line react/set-state-in-effect -- clear stale viewport override when disabled
      setBox(null)
      return
    }
    const vv = window.visualViewport
    const update = () => {
      // Only override while unzoomed and the visual viewport is meaningfully shorter
      // than the layout viewport (soft keyboard open on iOS Safari).
      const keyboardOpen = vv.scale <= 1.01 && window.innerHeight - vv.height > 80
      setBox(keyboardOpen ? { height: Math.round(vv.height), offsetTop: Math.round(vv.offsetTop) } : null)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [enabled])

  return enabled ? box : null
}
