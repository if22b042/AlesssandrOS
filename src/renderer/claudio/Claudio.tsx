import { useState } from 'react'
import { Segmented } from '../ui'
import { Chats } from './Chats'
import { Setup } from './Setup'
import { StartClaude } from './StartClaude'
import { Usage } from './Usage'
import './claudio.css'

type Tab = 'chats' | 'setup' | 'usage'
const TABS = [
  { value: 'chats', label: 'Chats' },
  { value: 'setup', label: 'Setup' },
  { value: 'usage', label: 'Usage' },
] as const

export function Claudio() {
  const [tab, setTab] = useState<Tab>('chats')
  return (
    <section className="screen-body claudio">
      <header className="screen-head cl-head">
        <div>
          <h1>Claudio</h1>
          <p className="screen-sub">Your Claude chats, setup and usage</p>
        </div>
        <StartClaude />
      </header>
      <Segmented label="Claudio view" options={TABS} value={tab} onChange={setTab} />
      {tab === 'chats' ? <Chats /> : tab === 'setup' ? <Setup /> : <Usage />}
    </section>
  )
}
