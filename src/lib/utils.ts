import type { KeyboardEvent } from 'react'

export { cn } from "cn"

export function isSubmitEnter(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches
}

export function confirmNodeDelete(terms: Array<string>): boolean {
  return window.confirm(`Delete ${terms.map((t) => `"${t}"`).join(', ')}? Its notes and edges are deleted too.`)
}
