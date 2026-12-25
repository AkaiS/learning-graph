// Entry for page-agent.js, which chrome.scripting.executeScript injects as a classic script.
// It must stay free of exports so the built file has none.
import { pageAgent } from './pageAgent.ts'

// Injected before every request. The first one stays, because it remembers the last page read.
globalThis.__lgPageAgent ??= pageAgent
