import { useMemo, type ReactNode } from 'react'
import { resolveWikiLink, type FilippoNote } from '../../shared/filippo'
import { parseMarkdown, type Block, type Inline } from './markdown'
import { parentPath } from './route'

export interface PreviewProps {
  text: string
  notes: readonly FilippoNote[]
  /** Path of the note being shown, to resolve relative links. */
  path: string
  onOpen: (path: string) => void
  /** A `[[link]]` to a note that does not exist yet. */
  onCreate: (name: string) => void
}

/** `a/b.md` + `../c.md` -> `c.md`; null when it leaves the root. */
function relativeTarget(from: string, href: string): string | null {
  const parts = parentPath(from) === '' ? [] : parentPath(from).split('/')
  for (const piece of href.split('#')[0]?.split('/') ?? []) {
    if (piece === '' || piece === '.') continue
    if (piece === '..') {
      if (parts.pop() === undefined) return null
    } else parts.push(piece)
  }
  return parts.length === 0 ? null : parts.join('/')
}

/** Renders the Markdown tree with React elements only: text is always escaped by React. */
export function Preview({ text, notes, path, onOpen, onCreate }: PreviewProps) {
  const blocks = useMemo(() => parseMarkdown(text), [text])

  function inline(items: Inline[]): ReactNode {
    return items.map((item, i) => {
      switch (item.t) {
        case 'text':
          return item.text
        case 'code':
          return <code key={i}>{item.text}</code>
        case 'strong':
          return <strong key={i}>{inline(item.children)}</strong>
        case 'em':
          return <em key={i}>{inline(item.children)}</em>
        case 'wiki': {
          const target = resolveWikiLink(item.name, notes)
          return target === null ? (
            <button key={i} type="button" className="fil-wiki" data-missing="" title={`Create ${item.name}`} onClick={() => onCreate(item.name)}>
              {item.label}
            </button>
          ) : (
            <button key={i} type="button" className="fil-wiki" onClick={() => onOpen(target)}>
              {item.label}
            </button>
          )
        }
        case 'link': {
          // Relative links to notes open in place; web links are shown, not followed: the window never navigates away.
          if (!/^(https?:|mailto:)/i.test(item.href) && /\.md(#.*)?$/i.test(item.href)) {
            const target = relativeTarget(path, decodeURI(item.href))
            if (target !== null && notes.some((n) => n.path === target)) {
              return (
                <button key={i} type="button" className="fil-wiki" onClick={() => onOpen(target)}>
                  {inline(item.children)}
                </button>
              )
            }
          }
          return (
            <span key={i} className="fil-extlink" title={item.href}>
              {inline(item.children)}
            </span>
          )
        }
      }
    })
  }

  function block(b: Block, i: number): ReactNode {
    switch (b.t) {
      case 'front':
        return (
          <pre key={i} className="fil-front">
            {b.text}
          </pre>
        )
      case 'heading': {
        const Tag = (`h${Math.min(6, b.level + 1)}`) as 'h2'
        return <Tag key={i}>{inline(b.inline)}</Tag>
      }
      case 'para':
        return <p key={i}>{inline(b.inline)}</p>
      case 'rule':
        return <hr key={i} />
      case 'code':
        return (
          <pre key={i} className="fil-code">
            <code>{b.text}</code>
          </pre>
        )
      case 'quote':
        return <blockquote key={i}>{b.blocks.map(block)}</blockquote>
      case 'list': {
        const Tag = b.ordered ? 'ol' : 'ul'
        return (
          <Tag key={i} className="fil-list">
            {b.items.map((item, n) => (
              <li key={n} style={{ marginLeft: `${item.depth * 1.5}rem` }}>
                {item.checked === null ? null : <span className="fil-task">{item.checked ? 'Done ' : 'Open '}</span>}
                {inline(item.inline)}
              </li>
            ))}
          </Tag>
        )
      }
    }
  }

  return <div className="fil-preview">{blocks.length === 0 ? <p className="fil-note">Nothing to show yet.</p> : blocks.map(block)}</div>
}
