import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import type { ExamInfo } from '../../main/umberto/types'
import { Button, ErrorState, Skeleton } from '../ui'
import { errorMessage, useExamInfo } from './hooks'
import { bytesToBase64, MAX_UPLOAD_BYTES } from './model'

const IDLE_MS = 1000
export const EXAM_INFO_EMPTY = "Anything about the exam: format, duration, the prof's hints, old exams. Without it Umberto estimates from the slides only."

type Saved = 'idle' | 'saving' | 'saved' | 'error'

/** Free text (saved on blur and after 1 s idle) plus dropped files, with an "Old exam" mark per file. */
export function ExamInfoBox({ course, onChanged }: { course: string; onChanged: () => void }) {
  const { load, reload } = useExamInfo(course)
  if (load.state === 'loading') return <Skeleton width="100%" height="6rem" />
  if (load.state === 'error') return <ErrorState title="Exam info did not load." detail={load.error} onRetry={reload} />
  return <Editor key={course} course={course} initial={load.data} onChanged={onChanged} />
}

function Editor({ course, initial, onChanged }: { course: string; initial: ExamInfo; onChanged: () => void }) {
  const [info, setInfo] = useState(initial)
  const [text, setText] = useState(initial.text)
  const [saved, setSaved] = useState<Saved>('idle')
  const [fileError, setFileError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const asked = useRef<number | null>(null)
  const timer = useRef<number | null>(null)
  const dirty = useRef(false)
  const latest = useRef(initial.text)

  async function save(): Promise<void> {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    if (!dirty.current) return
    const sent = latest.current
    dirty.current = false
    setSaved('saving')
    try {
      const next = await window.aos.invoke('umberto:exam-info-save', { course, text: sent })
      setInfo((i) => ({ ...i, updated: next.updated }))
      setSaved(dirty.current ? 'idle' : 'saved')
      onChanged()
    } catch {
      dirty.current = true
      setSaved('error')
    }
  }
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })

  // Keep focus on the control that replaced the one just used.
  useEffect(() => {
    const index = info.files.findIndex((f) => f.name === confirm)
    if (confirm !== null && index >= 0) {
      asked.current = index
      document.getElementById(`sj-keep-${index}`)?.focus()
    } else if (asked.current !== null) {
      document.getElementById(`sj-rm-${asked.current}`)?.focus()
      asked.current = null
    }
  }, [confirm]) // eslint-disable-line react-hooks/exhaustive-deps -- only the confirm swap moves focus

  // Leaving the page with unsaved text saves it.
  useEffect(
    () => () => {
      void saveRef.current()
    },
    [],
  )

  function edit(e: ChangeEvent<HTMLTextAreaElement>): void {
    setText(e.target.value)
    latest.current = e.target.value
    dirty.current = true
    setSaved('idle')
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void saveRef.current(), IDLE_MS)
  }

  async function addFiles(files: File[]): Promise<void> {
    if (files.length === 0) return
    setAdding(true)
    setFileError(null)
    let last: ExamInfo | null = null
    const failed: string[] = []
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) {
        failed.push(`${file.name} is larger than 100 MB`)
        continue
      }
      try {
        last = await window.aos.invoke('umberto:exam-info-add', { course, name: file.name, base64: bytesToBase64(new Uint8Array(await file.arrayBuffer())) })
      } catch (e) {
        failed.push(`${file.name}: ${errorMessage(e)}`)
      }
    }
    if (last) {
      const files2 = last.files
      setInfo((i) => ({ ...i, files: files2 }))
      onChanged()
    }
    setFileError(failed.length > 0 ? failed.join('. ') : null)
    setAdding(false)
  }

  async function change(run: () => Promise<ExamInfo>, failure: string): Promise<void> {
    setFileError(null)
    try {
      const next = await run()
      setInfo((i) => ({ ...i, files: next.files }))
      onChanged()
    } catch {
      setFileError(failure)
    }
  }

  const drop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    setOver(false)
    void addFiles([...e.dataTransfer.files])
  }

  return (
    <div className="sj-exam">
      <label className="visually-hidden" htmlFor="sj-exam-text">
        Exam info
      </label>
      <textarea id="sj-exam-text" className="umb-textarea" rows={5} value={text} placeholder={EXAM_INFO_EMPTY} onChange={edit} onBlur={() => void save()} />
      <p className="umb-note sj-saved" role="status">
        {saved === 'saving' ? 'Saving' : saved === 'saved' ? 'Saved' : saved === 'error' ? 'Not saved yet. It will try again when you leave the box.' : ''}
      </p>

      <div
        className="sj-drop"
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <span className="umb-note">Drop PDFs or photos here</span>
        <input ref={input} className="visually-hidden" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.gif,.webp" tabIndex={-1} aria-hidden="true" onChange={(e) => {
          const picked = [...(e.target.files ?? [])]
          e.target.value = ''
          void addFiles(picked)
        }} />
        <Button variant="secondary" busy={adding} onClick={() => input.current?.click()}>
          Add file
        </Button>
      </div>
      {fileError !== null ? (
        <p className="field-error" role="alert">
          {fileError}
        </p>
      ) : null}

      {info.files.length > 0 ? (
        <ul className="sj-list">
          {info.files.map((f, i) => (
            <li key={f.name} className="sj-row">
              <span className="sj-row-name">{f.name}</span>
              <label className="sj-check">
                <input type="checkbox" checked={f.oldExam} onChange={(e) => void change(() => window.aos.invoke('umberto:exam-info-mark', { course, name: f.name, oldExam: e.target.checked }), 'Could not change that file')} />
                Old exam
              </label>
              {confirm === f.name ? (
                <span className="umb-row">
                  <span className="umb-note">Remove it from the exam info?</span>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setConfirm(null)
                      void change(() => window.aos.invoke('umberto:exam-info-remove', { course, name: f.name }), 'Could not remove that file')
                    }}
                  >
                    Remove
                  </Button>
                  <Button id={`sj-keep-${i}`} variant="quiet" onClick={() => setConfirm(null)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <Button id={`sj-rm-${i}`} variant="quiet" onClick={() => setConfirm(f.name)} aria-label={`Remove ${f.name}`}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
