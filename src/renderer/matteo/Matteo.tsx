import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import type { WeatherData } from '../../main/wiring/types'
import { useNow } from '../lib/useNow'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import {
  conditionText,
  hourLabel,
  nextHours,
  outlook,
  precipitationText,
  rainSuggestion,
  temperatureText,
  updatedText,
  viennaDate,
  weekdayLabel,
} from './model'
import './matteo.css'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function Matteo() {
  const [data, setData] = useState<WeatherData | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const now = useNow(60_000)

  const load = useCallback(async (refresh: boolean) => {
    setRefreshing(refresh)
    try {
      setData(await window.aos.invoke('weather:get', refresh ? { refresh: true } : undefined))
      setError(null)
    } catch (e) {
      setError(message(e))
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    window.aos.invoke('weather:get').then(
      (d) => {
        if (!active) return
        setData(d)
        setError(null)
      },
      (e: unknown) => {
        if (active) setError(message(e))
      },
    )
    return () => {
      active = false
    }
  }, [])

  const date = new Date(now)
  const hours = data ? nextHours(data.hourly, date) : []
  const rain = rainSuggestion(hours)
  const current = data ? (data.current?.temperature ?? data.hourly[0]?.temperature ?? null) : null

  return (
    <section className="screen-body matteo">
      <header className="matteo-head">
        <h1>Matteo</h1>
        <Button variant="primary" busy={refreshing} onClick={() => void load(true)}>
          Refresh
        </Button>
      </header>

      {error !== null && data == null ? (
        <ErrorState title="The weather did not load." detail={error} onRetry={() => void load(false)} />
      ) : data === undefined ? (
        <div className="matteo-skeleton" aria-hidden="true">
          <Skeleton width="16rem" height="9rem" />
          <Skeleton height="5rem" />
        </div>
      ) : data === null ? (
        <EmptyState title="No forecast yet. Matteo needs a connection once." actionLabel="Try again" onAction={() => void load(true)} />
      ) : (
        <>
          <div className="matteo-now">
            <p className="matteo-temp num" aria-label={current === null ? 'No reading' : `${temperatureText(current)} degrees Celsius`}>
              <span>{current === null ? '--' : temperatureText(current)}</span>
              <span className="matteo-unit" aria-hidden="true">
                °C
              </span>
            </p>
            <div className="matteo-now-text">
              <p className="matteo-condition">{data.current ? conditionText(data.current.weatherCode) : 'No current reading'}</p>
              <p className="matteo-quiet">
                {data.place}. {updatedText(data)}
              </p>
            </div>
          </div>

          {error !== null ? (
            <p className="matteo-quiet" role="status">
              Showing the last forecast. The refresh failed: {error}
            </p>
          ) : null}

          {rain !== null ? (
            <p className="matteo-rain">
              {rain} <a href="#alessandro/morning">See the morning plan in Alessandro</a>
            </p>
          ) : null}

          <div className="matteo-section">
            <h2>Next hours</h2>
            {hours.length === 0 ? (
              <p className="matteo-quiet">No hourly forecast available.</p>
            ) : (
              <ol className="hours">
                {hours.map((h) => (
                  <li key={h.time} className="hour">
                    <span className="hour-time num">{hourLabel(h.time)}</span>
                    <span className="hour-temp num">{temperatureText(h.temperature)}°</span>
                    <span className="hour-cond">{conditionText(h.weatherCode)}</span>
                    <span className="hour-rain num">{precipitationText(h.precipitationProbability)}</span>
                    <span className="hour-bar" aria-hidden="true" style={{ '--rain': h.precipitationProbability / 100 } as CSSProperties} />
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="matteo-section">
            <h2>Next three days</h2>
            <ul className="days">
              {outlook(data.daily, viennaDate(date)).map((d) => (
                <li key={d.date} className="day">
                  <span className="day-name">{weekdayLabel(d.date)}</span>
                  <span className="day-cond">{conditionText(d.weatherCode)}</span>
                  <span className="day-range num">
                    {temperatureText(d.tMin)}° to {temperatureText(d.tMax)}°
                  </span>
                  <span className="day-rain num">{precipitationText(d.precipitationProbabilityMax)}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  )
}
