import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { GameEntry } from '../../main/games/types'
import type { GamesListResponse } from '../../main/wiring/types'
import { Button, EmptyState, ErrorState, Field, Skeleton } from '../ui'
import { coverUrl, launchRequest, tileInitials, validateNewGame, visibleGames } from './model'
import './giacomo.css'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function Cover({ game }: { game: GameEntry }) {
  const url = coverUrl(game.cover)
  const [failed, setFailed] = useState(false)
  if (url === null || failed) {
    return (
      <div className="game-tile" aria-hidden="true">
        <span className="game-tile-initials">{tileInitials(game.name)}</span>
      </div>
    )
  }
  return <img className="game-cover" src={url} alt="" onError={() => setFailed(true)} />
}

function GameCard({ game, busy, onPlay, onRemove }: { game: GameEntry; busy: boolean; onPlay: () => void; onRemove: () => void }) {
  return (
    <li className="game" data-ctx-label={`Game: ${game.name}`}>
      <Cover game={game} />
      <div className="game-body">
        <h3 className="game-name">{game.name}</h3>
        <div className="game-actions">
          <Button variant="secondary" busy={busy} aria-label={`Play ${game.name}`} onClick={onPlay}>
            Play
          </Button>
          {game.source === 'manual' ? (
            <Button variant="quiet" aria-label={`Remove ${game.name}`} onClick={onRemove}>
              Remove
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  )
}

export function Giacomo() {
  const [data, setData] = useState<GamesListResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [launching, setLaunching] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [exePath, setExePath] = useState('')
  const [formErrors, setFormErrors] = useState<{ name?: string; exePath?: string }>({})
  const [addBusy, setAddBusy] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let active = true
    window.aos
      .invoke('games:list')
      .then((r) => {
        if (!active) return
        setData(r)
        setError(null)
      })
      .catch((e: unknown) => {
        if (active) setError(message(e))
      })
    return () => {
      active = false
    }
  }, [tick])

  const reload = useCallback(() => setTick((n) => n + 1), [])

  async function play(game: GameEntry): Promise<void> {
    const request = launchRequest(game)
    if (request === null) return
    setLaunching(game.id)
    setNote(null)
    try {
      await window.aos.invoke('games:launch', request)
    } catch (e) {
      setNote(`${game.name} did not start. ${message(e)}`)
    } finally {
      setLaunching(null)
    }
  }

  async function remove(game: GameEntry): Promise<void> {
    setNote(null)
    try {
      await window.aos.invoke('games:remove-manual', { id: game.id })
      reload()
    } catch (e) {
      setNote(`${game.name} was not removed. ${message(e)}`)
    }
  }

  async function add(e: FormEvent): Promise<void> {
    e.preventDefault()
    const errors = validateNewGame(name, exePath)
    setFormErrors(errors)
    if (errors.name !== undefined || errors.exePath !== undefined) return
    setAddBusy(true)
    try {
      await window.aos.invoke('games:add-manual', { name: name.trim(), exePath: exePath.trim() })
      setName('')
      setExePath('')
      setAdding(false)
      reload()
    } catch (err) {
      setFormErrors({ exePath: message(err) })
    } finally {
      setAddBusy(false)
    }
  }

  const games = data === null ? [] : visibleGames(data.games, query)

  return (
    <section className="screen-body giacomo">
      <header className="giacomo-head">
        <h1>Giacomo</h1>
        <Button variant="primary" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
          Add game
        </Button>
      </header>

      {adding ? (
        <form className="giacomo-add" onSubmit={(e) => void add(e)}>
          <Field label="Name" value={name} error={formErrors.name} onChange={(e) => setName(e.target.value)} />
          <Field
            label="Path to the .exe"
            hint="The full path, for example C:\Games\Game\game.exe."
            value={exePath}
            error={formErrors.exePath}
            onChange={(e) => setExePath(e.target.value)}
          />
          <div className="giacomo-add-actions">
            <Button type="submit" busy={addBusy}>
              Save game
            </Button>
            <Button variant="quiet" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {error !== null ? (
        <ErrorState title="Games did not load." detail={error} onRetry={reload} />
      ) : data === null ? (
        <ul className="game-grid" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <li key={n} className="game">
              <Skeleton height="12rem" />
              <Skeleton height="2.75rem" />
            </li>
          ))}
        </ul>
      ) : data.games.length === 0 ? (
        <EmptyState title="No games found yet. Steam games appear here by themselves." actionLabel="Add a game" onAction={() => setAdding(true)} />
      ) : (
        <>
          <Field className="giacomo-filter" label="Filter games" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          {note !== null ? (
            <p className="giacomo-note" role="status">
              {note}
            </p>
          ) : null}
          {games.length === 0 ? (
            <p className="giacomo-none">No game matches that filter.</p>
          ) : (
            <ul className="game-grid">
              {games.map((g) => (
                <GameCard key={g.id} game={g} busy={launching === g.id} onPlay={() => void play(g)} onRemove={() => void remove(g)} />
              ))}
            </ul>
          )}
        </>
      )}

      {data !== null && data.problems.length > 0 ? (
        <div className="giacomo-problems">
          <h2>Problems</h2>
          <ul className="giacomo-problem-list">
            {data.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
