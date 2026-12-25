import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './index.css'
import App from './App.tsx'
import { SidePanel } from './components/SidePanel.tsx'

const root = document.getElementById('root')
if (!root) { throw new Error('index.html has no #root element') }

// The browser extension's side panel frames `/?embed=sidepanel`.
const embedded = new URLSearchParams(window.location.search).get('embed') === 'sidepanel'

createRoot(root).render(<StrictMode>{embedded ? <SidePanel /> : <App />}</StrictMode>)
