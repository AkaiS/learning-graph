import { useSyncExternalStore } from 'react'

const PHONE_QUERY = '(max-width: 767px), (pointer: coarse) and (max-width: 1023px)'
const media = window.matchMedia(PHONE_QUERY)

function subscribe(onChange: () => void) {
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, () => media.matches)
}
