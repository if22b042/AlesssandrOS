import { useEffect, useMemo, useState } from 'react'
import type { ChatFolder, ChatOrgData, ChatSession } from '../../main/chats/types'
import type { ChatsListResponse, ChatsOrgRequest } from '../../main/wiring/types'
import { Button, EmptyState, ErrorState, Field, Skeleton } from '../ui'
import { errorMessage, useRequest } from './hooks'
import { activityText, chatTitle, filterGroups, folderCounts, folderName, projectName } from './model'

interface RowProps {
  session: ChatSession
  org: ChatOrgData
  now: Date
  onMove: (chatId: string, folderId: string | null) => void
  onResume: (chatId: string) => void
  resuming: boolean
  problem: string | null
}

function ChatRow({ session, org, now, onMove, onResume, resuming, problem }: RowProps) {
  const folder = org.chatFolder[session.id]
  const title = chatTitle(session, org)
  return (
    <li className="cl-chat" data-ctx-label={`Chat: ${title}`}>
      <div className="cl-chat-main">
        <p className="cl-chat-title">{title}</p>
        <p className="cl-chat-meta">
          <span>{activityText(session.lastAt, now)}</span>
          <span className="num">{session.messageCount} messages</span>
          {session.gitBranch ? <span>Branch {session.gitBranch}</span> : null}
          {folder !== undefined ? <span>In {folderName(org.folders, folder) ?? 'a folder'}</span> : null}
        </p>
        {problem !== null ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
      <label className="cl-select">
        <span className="visually-hidden">Move “{title}” to a folder</span>
        <select className="field-input" value={folder ?? ''} onChange={(e) => onMove(session.id, e.target.value === '' ? null : e.target.value)}>
          <option value="">No folder</option>
          {org.folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <Button variant="secondary" busy={resuming} onClick={() => onResume(session.id)} aria-label={`Resume ${title}`}>
        Resume
      </Button>
    </li>
  )
}

interface FolderBarProps {
  folders: ChatFolder[]
  counts: ReturnType<typeof folderCounts>
  selected: string | null
  onSelect: (id: string | null) => void
  onOrg: (req: ChatsOrgRequest) => Promise<void>
  error: string | null
}

function FolderBar({ folders, counts, selected, onSelect, onOrg, error }: FolderBarProps) {
  const [editing, setEditing] = useState<'new' | 'rename' | null>(null)
  const [name, setName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const current = folders.find((f) => f.id === selected)

  async function save(): Promise<void> {
    const trimmed = name.trim()
    if (trimmed === '') return
    if (editing === 'new') await onOrg({ op: 'create-folder', name: trimmed })
    else if (editing === 'rename' && current) await onOrg({ op: 'rename-folder', id: current.id, name: trimmed })
    setEditing(null)
  }

  const item = (id: string | null, label: string, count: number) => (
    <li key={id ?? 'all'}>
      <button type="button" className="cl-folder" aria-current={selected === id} onClick={() => onSelect(id)}>
        <span>{label}</span>
        <span className="num cl-count">{count}</span>
      </button>
    </li>
  )

  return (
    <nav className="cl-folders" aria-label="Folders">
      <ul>
        {item(null, 'All chats', counts.all)}
        {folders.length > 0 ? item('none', 'No folder', counts.none) : null}
        {folders.map((f) => item(f.id, f.name, counts.byFolder[f.id] ?? 0))}
      </ul>
      {editing !== null ? (
        <form
          className="cl-inline"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Field label={editing === 'new' ? 'New folder name' : 'Folder name'} value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} />
          <div className="cl-row">
            <Button type="submit" variant="secondary" disabled={name.trim() === ''}>
              Save
            </Button>
            <Button variant="quiet" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="cl-row">
          <Button
            variant="secondary"
            onClick={() => {
              setName('')
              setEditing('new')
            }}
          >
            New folder
          </Button>
          {current ? (
            <>
              <Button
                variant="quiet"
                onClick={() => {
                  setName(current.name)
                  setEditing('rename')
                }}
              >
                Rename
              </Button>
              {confirmDelete ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setConfirmDelete(false)
                    void onOrg({ op: 'delete-folder', id: current.id }).then(() => onSelect(null))
                  }}
                >
                  Delete, chats stay
                </Button>
              ) : (
                <Button variant="quiet" onClick={() => setConfirmDelete(true)}>
                  Delete
                </Button>
              )}
            </>
          ) : null}
        </div>
      )}
      {error !== null ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </nav>
  )
}

export function Chats() {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [project, setProject] = useState<string | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [resuming, setResuming] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null)
  const [orgError, setOrgError] = useState<string | null>(null)
  // The org answer of a folder action, valid only for the list it was made against.
  const [override, setOverride] = useState<{ list: unknown; org: ChatOrgData } | null>(null)
  const now = useMemo(() => new Date(), [])

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 250)
    return () => window.clearTimeout(t)
  }, [query])

  const { load, reload } = useRequest<ChatsListResponse>(
    () => window.aos.invoke('chats:list', debounced ? { query: debounced } : undefined),
    debounced,
  )

  if (load.state === 'loading') {
    return (
      <div className="cl-skeleton" aria-busy="true" aria-label="Loading chats">
        <Skeleton height="2.5rem" width="20rem" />
        <Skeleton height="4.5rem" />
        <Skeleton height="4.5rem" />
        <Skeleton height="4.5rem" />
      </div>
    )
  }
  if (load.state === 'error') return <ErrorState title="Chats did not load." detail={load.error} onRetry={reload} />

  const list = load.data
  const org = override !== null && override.list === load.data ? override.org : load.data.org
  const counts = folderCounts(load.data.groups, org)
  const projects = load.data.groups.map((g) => g.project)
  const groups = filterGroups(load.data.groups, org, { project, folder })
  const shown = groups.reduce((n, g) => n + g.sessions.length, 0)

  async function onOrg(req: ChatsOrgRequest): Promise<void> {
    setOrgError(null)
    try {
      setOverride({ list, org: await window.aos.invoke('chats:org', req) })
    } catch (e) {
      setOrgError(errorMessage(e))
    }
  }

  async function resume(id: string): Promise<void> {
    setProblem(null)
    setResuming(id)
    try {
      await window.aos.invoke('chats:resume', { id })
    } catch (e) {
      setProblem({ id, text: errorMessage(e).replace(/^chats:resume: /, '') })
    } finally {
      setResuming(null)
    }
  }

  function toggle(p: string): void {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!next.delete(p)) next.add(p)
      return next
    })
  }

  return (
    <div className="cl-chats">
      <FolderBar key={folder ?? 'all'} folders={org.folders} counts={counts} selected={folder} onSelect={setFolder} onOrg={onOrg} error={orgError} />
      <div className="cl-chat-list">
        <div className="cl-toolbar">
          <Field label="Search chats" type="search" value={query} placeholder="Title, summary or first message" onChange={(e) => setQuery(e.target.value)} />
          <label className="cl-labelled">
            <span className="field-label">Project</span>
            <select className="field-input" value={project ?? ''} onChange={(e) => setProject(e.target.value === '' ? null : e.target.value)}>
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p} value={p}>
                  {projectName(p)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="cl-note num" role="status">
          {shown} of {load.data.total} chats
        </p>
        {groups.length === 0 ? (
          <EmptyState
            title={debounced || project !== null || folder !== null ? 'No chat matches.' : 'No Claude chats found yet.'}
            actionLabel={debounced || project !== null || folder !== null ? 'Clear filters' : 'Scan again'}
            onAction={() => {
              if (debounced || project !== null || folder !== null) {
                setQuery('')
                setProject(null)
                setFolder(null)
              } else void window.aos.invoke('chats:list', { refresh: true }).then(reload)
            }}
          />
        ) : (
          groups.map((g) => {
            const closed = collapsed.has(g.project)
            return (
              <section key={g.project} className="cl-group">
                <h2 className="cl-group-head">
                  <button type="button" className="cl-group-button" aria-expanded={!closed} onClick={() => toggle(g.project)}>
                    <span className="cl-group-name">{projectName(g.project)}</span>
                    <span className="cl-group-path">{g.project}</span>
                    <span className="num cl-count">{g.sessions.length}</span>
                  </button>
                </h2>
                {closed ? null : (
                  <ul className="cl-chat-rows">
                    {g.sessions.map((s) => (
                      <ChatRow
                        key={s.id}
                        session={s}
                        org={org}
                        now={now}
                        onMove={(id, f) => void onOrg({ op: 'move-chat', chatId: id, folderId: f })}
                        onResume={(id) => void resume(id)}
                        resuming={resuming === s.id}
                        problem={problem?.id === s.id ? problem.text : null}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )
          })
        )}
      </div>
    </div>
  )
}
