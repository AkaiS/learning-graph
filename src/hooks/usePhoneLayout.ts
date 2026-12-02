import { useSyncExternalStore } from 'react'

// A phone in either orientation (a Pixel 7 in landscape is 915px wide), or any narrow window.
const PHONE_QUERY = '(max-width: 767px), (pointer: coarse) and (max-width: 1023px)'
const media = window.matchMedia(PHONE_QUERY)

function subscribe(onChange: () => void) {
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, () => media.matches)
}
