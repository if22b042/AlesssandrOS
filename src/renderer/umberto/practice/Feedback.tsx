import type { PracticeAnswer, PracticeItem } from '../../../main/umberto/types'
import { Markdown } from '../ClaudeColumn'

/** What was right, what was missing, where to reread, and the model answer. */
export function Feedback({ item, grade, onOpen }: { item: PracticeItem; grade: NonNullable<PracticeAnswer['grade']>; onOpen: (path: string, page?: number) => void }) {
  const file = grade.file ?? item.file
  const page = grade.page ?? item.page
  const name = file.split('/').pop() ?? file
  return (
    <div className="qz-reveal" role="status">
      <p className="qz-score">
        {grade.score} of {item.points}
        {grade.provider === 'opencode' ? <span className="cl-backup"> backup model</span> : null}
      </p>
      {grade.right !== '' ? <p>{grade.right}</p> : null}
      {grade.missing !== '' ? <p>{grade.missing}</p> : null}
      <p>
        <button type="button" className="cl-cite" onClick={() => onOpen(file, page)}>
          {name} p. {page}
        </button>
      </p>
      <details>
        <summary>Model answer</summary>
        <Markdown text={item.reference} />
      </details>
    </div>
  )
}
