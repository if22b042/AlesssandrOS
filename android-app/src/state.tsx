import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PcClient, type TodayResponse } from './lib/api'
import { alarmPort, cancelAlarm, configureBackground, usagePort } from './lib/native'
import { OfflineQueue } from './lib/queue'
import { isPaired, loadSettings, saveSettings, type AppSettings } from './lib/settings'
import { browserStore } from './lib/storage'
import { cachedThoughts, cachedToday, runSync, type SyncResult, type ThoughtCache } from './lib/sync'

interface AppState {
  settings: AppSettings
  update(patch: Partial<AppSettings>): void
  client: PcClient | null
  queue: OfflineQueue
  today: TodayResponse | null
  thoughts: ThoughtCache
  syncing: boolean
  last: SyncResult | null
  lastSyncAt: string | null
  /** Bumps whenever the queue changes, so lists redraw. */
  tick: number
  bump(): void
  sync(): Promise<void>
}

const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('AppProvider missing')
  return v
}

export function AppProvider({ children }: { children: ReactNode }) {
  const kv = useMemo(() => browserStore(), [])
  const queue = useMemo(() => new OfflineQueue(kv), [kv])
  const [settings, setSettings] = useState(() => loadSettings(kv))
  const [today, setToday] = useState(() => cachedToday(kv))
  const [thoughts, setThoughts] = useState(() => cachedThoughts(kv))
  const [syncing, setSyncing] = useState(false)
  const [last, setLast] = useState<SyncResult | null>(null)
  const [lastSyncAt, setLastSyncAt] = useState(() => kv.get('aos.last-sync'))
  const [tick, setTick] = useState(0)
  const busy = useRef(false)

  const client = useMemo(
    () => (isPaired(settings) ? new PcClient({ baseUrl: settings.baseUrl as string, token: settings.token as string }) : null),
    [settings],
  )

  const update = useCallback(
    (patch: Partial<AppSettings>) => {
      const next = saveSettings(kv, patch)
      setSettings(next)
      void configureBackground(next).catch(() => undefined)
      if (patch.alarmFromPlan === false) {
        kv.remove('aos.alarm')
        void cancelAlarm().catch(() => undefined)
      }
    },
    [kv],
  )

  const sync = useCallback(async () => {
    if (!client || busy.current) return
    busy.current = true
    setSyncing(true)
    try {
      const result = await runSync({ client, queue, kv, settings, alarm: alarmPort, usage: usagePort })
      setLast(result)
      setToday(result.today)
      setThoughts(cachedThoughts(kv))
      setLastSyncAt(kv.get('aos.last-sync'))
      if (result.status === 'unauthorized') update({ token: null })
    } finally {
      busy.current = false
      setSyncing(false)
      setTick((n) => n + 1)
    }
  }, [client, queue, kv, settings, update])

  // FR-AND-04: sync when the app opens and when it comes back to the front.
  const syncRef = useRef(sync)
  syncRef.current = sync
  useEffect(() => {
    void syncRef.current()
    const onShow = (): void => {
      if (document.visibilityState === 'visible') void syncRef.current()
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [client])

  const bump = useCallback(() => setTick((n) => n + 1), [])
  const value: AppState = { settings, update, client, queue, today, thoughts, syncing, last, lastSyncAt, tick, bump, sync }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
