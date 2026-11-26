import { useEffect, useState } from 'react'
import { Button } from '../ui'

const LINES: Record<string, string> = {
  'goal progress': 'Your goals moved forward.',
  'steady consistency': 'You keep showing up.',
  'a small win': 'A small win, noticed.',
}

/** FR-AL-34: a calm, dismissible moment. No confetti, no emoji; reduced motion removes the fade. */
export function Celebration({ reason }: { reason: string }) {
  const [open, setOpen] = useState(true)
  useEffect(() => {
    void window.aos.invoke('rituals:mark', { event: 'celebrated' }).catch(() => undefined)
  }, [])
  if (!open) return null
  return (
    <section className="rt-celebration" aria-label="A moment">
      <p className="rt-celebration-line">{LINES[reason] ?? 'Well done.'}</p>
      <Button variant="secondary" onClick={() => setOpen(false)}>
        Thanks
      </Button>
    </section>
  )
}
