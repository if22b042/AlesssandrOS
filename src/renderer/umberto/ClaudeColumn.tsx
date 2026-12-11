import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import type { ChatTurn, Depth, UniFile } from '../../main/umberto/types'
import { parseMarkdown, type Block, type Inline } from '../filippo/markdown'
import { Button, Segmented } from '../ui'
import { ASK_ERROR, ask, courseOf, createLessonCache, DEPTHS, depthLabel, LESSON_ERROR, splitCitations, statusLines, type Invoke, type Lesson } from './claudeModel'
import type { Load } from './hooks'

import './claude.css'

const invoke: Invoke = (channel, payload) => window.aos.invoke(channel, payload)
const lessons = createLessonCache(invoke)
const STATUS_POLL_MS = 10_000

/** Text with `[p. N]` turned into buttons that jump to the page. */
function cited(text: string, onJump?: (page: number) => void): ReactNode {
  if (!onJump) return text
  return splitCitations(text).map((piece, i) =>
    piece.kind === 'text' ? (
      piece.text
    ) : (
      <button key={i} type="button" className="cl-cite" aria-label={`Go to page ${piece.page}`} onClick={() => onJump(piece.page)}>
        {piece.label}
      </button>
    ),
  )
}

/** Model output as Markdown, built from React elements only: nothing is ever injected as HTML. Links are shown, not followed. */
export function Markdown({ text, onJump }: { text: string; onJump?: (page: number) => void }) {
  const inline = (items: Inline[]): ReactNode =>
    items.map((item, i) => {
      switch (item.t) {
        case 'text':
          return <span key={i}>{cited(item.text, onJump)}</span>
        case 'code':
          return <code key={i}>{item.text}</code>
        case 'strong':
          return <strong key={i}>{inline(item.children)}</strong>
        case 'em':
          return <em key={i}>{inline(item.children)}</em>
        case 'link':
          return <span key={i}>{inline(item.children)}</span>
        case 'wiki':
          return <span key={i}>{item.label}</span>
      }
    })

  const block = (b: Block, i: number): ReactNode => {
    switch (b.t) {
      case 'front':
        return null
      case 'heading': {
        const Tag = `h${Math.min(6, b.level + 2)}` as 'h3'
        return <Tag key={i}>{inline(b.inline)}</Tag>
      }
      case 'para':
        return <p key={i}>{inline(b.inline)}</p>
      case 'rule':
        return <hr key={i} />
      case 'code':
        return (
          <pre key={i}>
            <code>{b.text}</code>
          </pre>
        )
      case 'quote':
        return <blockquote key={i}>{b.blocks.map(block)}</blockquote>
      case 'list': {
        const Tag = b.ordered ? 'ol' : 'ul'
        return (
          <Tag key={i}>
            {b.items.map((item, n) => (
              <li key={n} style={{ marginLeft: `${item.depth * 1.25}rem` }}>
                {inline(item.inline)}
              </li>
            ))}
          </Tag>
        )
      }
    }
  }

  return <div className="cl-md">{parseMarkdown(text).map(block)}</div>
}

export function StatusLines({ fallback, digest }: { fallback: boolean; digest: string | null }) {
  const lines = statusLines(fallback, digest)
  if (lines.length === 0) return null
  return (
    <div className="cl-status" role="status">
      {lines.map((line) => (
        <p key={line} className="umb-note">
          {line}
        </p>
      ))}
    </div>
  )
}

export interface ClaudeColumnProps {
  file: UniFile
  page: number
  selection: string | null
  onJump: (page: number) => void
}

type LessonState = { state: 'idle' } | { state: 'loading' } | { state: 'error' } | { state: 'ready'; lesson: Lesson }

export function ClaudeColumn({ file, page, selection, onJump }: ClaudeColumnProps) {
  const [chat, setChat] = useState<Load<ChatTurn[]>>({ state: 'loading' })
  const [depth, setDepth] = useState<Depth>('normal')
  const [text, setText] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [digest, setDigest] = useState<string | null>(null)
  const [fallback, setFallback] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [lesson, setLesson] = useState<LessonState>({ state: 'idle' })
  const [lessonOpen, setLessonOpen] = useState(false)
  const log = useRef<HTMLDivElement>(null)

  const course = courseOf(file.path)
  const chosen = selection !== null && selection.trim() !== '' && dismissed !== selection ? selection : null

  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:chat', { course }).then(
      (data) => active && setChat({ state: 'ready', data }),
      () => active && setChat({ state: 'error', error: 'Earlier chat did not load.' }),
    )
    return () => {
      active = false
    }
  }, [course])

  // Study status: only while the column is open.
  useEffect(() => {
    let active = true
    const poll = (): void => {
      window.aos.invoke('umberto:study-status').then(
        (s) => active && setFallback(s.fallback),
        () => undefined,
      )
    }
    poll()
    const t = window.setInterval(poll, STATUS_POLL_MS)
    return () => {
      active = false
      window.clearInterval(t)
    }
  }, [])

  const turns = chat.state === 'ready' ? chat.data : []
  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns.length, pending])

  async function send(): Promise<void> {
    const question = text.trim()
    if (question === '' || pending !== null) return
    setError(null)
    setPending(question)
    setText('') // typing during the wait starts the next question
    const asked = { at: new Date().toISOString(), role: 'user', text: question, page, file: file.path, depth } satisfies ChatTurn
    try {
      const res = await ask(invoke, { path: file.path, page, selection: chosen, question, depth })
      const reply: ChatTurn = { at: new Date().toISOString(), role: 'assistant', text: res.answer, page, file: file.path, depth: res.depth, provider: res.provider }
      setChat((c) => ({ state: 'ready', data: [...(c.state === 'ready' ? c.data : []), asked, reply] }))
      setDigest(res.digest)
    } catch {
      setText((t) => (t === '' ? question : t)) // give the question back so a retry is one key press
      setError(ASK_ERROR)
    } finally {
      setPending(null)
    }
  }

  function onSubmit(e: FormEvent): void {
    e.preventDefault()
    void send()
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  async function loadLesson(regenerate = false): Promise<void> {
    setLesson({ state: 'loading' })
    try {
      setLesson({ state: 'ready', lesson: await lessons.get(file.path, regenerate) })
    } catch {
      setLesson({ state: 'error' })
    }
  }

  function toggleLesson(): void {
    if (lessonOpen) {
      setLessonOpen(false)
      return
    }
    setLessonOpen(true)
    if (lesson.state !== 'ready') void loadLesson()
  }

  const waiting = pending !== null

  return (
    <aside className="cl-col" aria-label="Claude">
      <header className="cl-head">
        <Segmented label="Answer depth" options={DEPTHS} value={depth} onChange={setDepth} />
        <Button variant="secondary" aria-expanded={lessonOpen} busy={lesson.state === 'loading'} onClick={toggleLesson}>
          Lesson for this lecture
        </Button>
      </header>

      <StatusLines fallback={fallback} digest={digest} />

      <div className="cl-scroll" ref={log}>
        {lessonOpen ? (
          <section className="cl-lesson" aria-label="Lesson">
            {lesson.state === 'ready' ? (
              <>
                <Markdown text={lesson.lesson.markdown} onJump={onJump} />
                <div className="umb-row">
                  <Button variant="quiet" onClick={() => void loadLesson(true)}>
                    Write it again
                  </Button>
                  <Button variant="quiet" onClick={() => setLessonOpen(false)}>
                    Close lesson
                  </Button>
                </div>
              </>
            ) : lesson.state === 'error' ? (
              <p className="field-error" role="alert">
                {LESSON_ERROR}
              </p>
            ) : (
              <p className="umb-note" role="status">
                Writing the lesson…
              </p>
            )}
          </section>
        ) : null}

        {chat.state === 'error' ? <p className="umb-note">{chat.error}</p> : null}
        {chat.state === 'ready' && turns.length === 0 && !waiting ? <p className="umb-note">Ask about this page, or a few pages around it.</p> : null}
        <div className="cl-log" role="log" aria-label="Conversation" aria-live="polite">
          {turns.map((t) => (
            <Turn key={`${t.at}-${t.role}`} turn={t} current={t.file === undefined || t.file === file.path} onJump={onJump} />
          ))}
          {waiting ? (
            <>
              <Turn turn={{ at: '', role: 'user', text: pending, page, depth }} current onJump={onJump} />
              <p className="umb-note cl-wait" role="status">
                Claude is reading…
              </p>
            </>
          ) : null}
        </div>
      </div>

      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      <form className="cl-form" onSubmit={onSubmit}>
        {chosen !== null ? (
          <span className="cl-chip">
            About the selection
            <button type="button" className="cl-chip-x" aria-label="Remove the selection from the question" onClick={() => setDismissed(selection)}>
              <span aria-hidden="true">×</span>
            </button>
          </span>
        ) : null}
        <textarea
          className="umb-textarea"
          rows={3}
          aria-label="Question for Claude"
          placeholder={`Ask about page ${page}…`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="umb-row">
          <Button type="submit" variant="primary" busy={waiting} disabled={text.trim() === '' && !waiting}>
            Ask
          </Button>
          <span className="umb-note">Enter to send, Shift+Enter for a new line</span>
        </div>
      </form>
    </aside>
  )
}

function Turn({ turn, current, onJump }: { turn: ChatTurn; current: boolean; onJump: (page: number) => void }) {
  const mine = turn.role === 'user'
  const meta = [
    mine ? (turn.page !== undefined ? `Page ${turn.page}` : null) : turn.depth !== undefined ? depthLabel(turn.depth) : null,
    !current ? 'Another lecture' : null,
  ].filter((m): m is string => m !== null)
  return (
    <article className="cl-turn" data-role={turn.role}>
      <p className="cl-meta">
        <span>{mine ? 'You' : 'Claude'}</span>
        {meta.map((m) => (
          <span key={m}>{m}</span>
        ))}
        {turn.provider === 'opencode' ? <span className="cl-backup">backup model</span> : null}
      </p>
      {mine ? <p className="cl-ask">{turn.text}</p> : <Markdown text={turn.text} onJump={onJump} />}
    </article>
  )
}
