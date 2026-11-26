import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/app.css'
import { CommandBar } from '../command'
import { App } from './App'

// The command bar is its own window: the same bundle, selected by `#command`.
const Root = window.location.hash.startsWith('#command') ? CommandBar : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
