// Options page: where Learning Graph runs.
import { DEFAULT_ORIGIN, loadOrigin, saveOrigin, toOrigin } from './config.ts'

const form = document.querySelector('form')
const input = document.querySelector<HTMLInputElement>('#origin')
const status = document.querySelector<HTMLParagraphElement>('#status')
if (!form || !input || !status) { throw new Error('options.html is missing its form') }

input.placeholder = DEFAULT_ORIGIN
input.value = await loadOrigin()

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const origin = toOrigin(input.value || DEFAULT_ORIGIN)
  if (!origin) {
    status.textContent = 'Enter an address that starts with http:// or https://'
    return
  }
  void saveOrigin(origin).then(() => {
    input.value = origin
    status.textContent = `Saved. Close and reopen the side panel to load ${origin}.`
  })
})
