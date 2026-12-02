import type { KeyboardEvent } from 'react'

export { cn } from "cn"

// Enter without Shift, outside IME composition, submits a text box. On a touch screen
// the soft keyboard's Enter inserts a line break instead and the button submits.
export function isSubmitEnter(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches
}
