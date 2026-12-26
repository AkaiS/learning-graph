import { useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'

const MIN_ROOM = 200

/**
 * The height between a row of the article and the bottom of the scroller. The keyboard and the Domain bar shrink the
 * scroller, so it scrolls the row up until MIN_ROOM fits under it. The reading position comes back when the row goes.
 */
export function useRoomUnderRow(rowRef: RefObject<HTMLElement | null>, scrollRef: RefObject<HTMLElement | null>): number {
  const [room, setRoom] = useState(0)

  useLayoutEffect(() => {
    const row = rowRef.current
    const scroller = scrollRef.current
    if (!row || !scroller) { return }
    const start = scroller.scrollTop
    const topInView = () => row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    const fit = () => {
      const topInArticle = scroller.scrollTop + topInView()
      const lowestTop = Math.max(0, scroller.clientHeight - row.offsetHeight - MIN_ROOM)
      scroller.scrollTop = topInArticle - Math.min(Math.max(0, topInArticle - start), lowestTop)
      setRoom(scroller.clientHeight - topInView() - row.offsetHeight)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(scroller)
    return () => {
      observer.disconnect()
      scroller.scrollTop = start
    }
  }, [rowRef, scrollRef])

  return room
}
