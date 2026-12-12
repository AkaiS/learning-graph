import { useEffect, useState } from 'react'

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'password', 'tel', 'number'])

function isTextField(el: Element | null): boolean {
  if (!el) { return false }
  if (el.tagName === 'TEXTAREA') { return true }
  if (el.tagName === 'INPUT') { return TEXT_INPUT_TYPES.has(el.getAttribute('type') ?? 'text') }
  return el.getAttribute('contenteditable') === 'true'
}

// Whether a text field has focus on a touch device, i.e. the on-screen keyboard is up.
// The phone hides its bottom bar only then, so a text box sits directly on the keyboard.
// With a mouse (a narrow desktop window) there is no on-screen keyboard, so it stays false.
export function useTextFieldFocused(enabled: boolean): boolean {
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!enabled) { return }
    let timer = 0
    // focusout fires before focus lands on the next element; read activeElement once it settles.
    const update = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() =>
        setFocused(window.matchMedia('(pointer: coarse)').matches && isTextField(document.activeElement)),
      )
    }
    update()
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
      setFocused(false)
    }
  }, [enabled])

  return enabled && focused
}
