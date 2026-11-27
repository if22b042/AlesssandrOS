/** Bridges to the Kotlin plugins (AosAlarm, AosUsage, AosSync). In a browser (`npm run dev`) they are harmless stand-ins. */
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { UsageEntry } from './api'
import type { AlarmPort, UsagePort } from './sync'
import type { AppSettings } from './settings'

interface AosAlarmPlugin {
  set(args: { time: string; label: string; mode: 'manager' | 'clock-app' }): Promise<{ set: boolean }>
  cancel(): Promise<void>
}
interface AosUsagePlugin {
  hasAccess(): Promise<{ granted: boolean }>
  openSettings(): Promise<void>
  daily(args: { date: string }): Promise<{ entries: UsageEntry[] }>
}
interface AosSyncPlugin {
  /** Hands the connection to the background worker and (re)schedules it: every 30 minutes on Wi-Fi, only while paired. */
  configure(args: { baseUrl: string | null; token: string | null; deviceName: string; alarmFromPlan: boolean; alarmMode: string; usageUpload: boolean }): Promise<void>
}

export const isNative = (): boolean => Capacitor.isNativePlatform()

const aosAlarm = registerPlugin<AosAlarmPlugin>('AosAlarm')
const aosUsage = registerPlugin<AosUsagePlugin>('AosUsage')
const aosSync = registerPlugin<AosSyncPlugin>('AosSync')

export const alarmPort: AlarmPort = {
  async set(args) {
    if (isNative()) await aosAlarm.set(args)
  },
}

export const usagePort: UsagePort = {
  async hasAccess() {
    return isNative() ? (await aosUsage.hasAccess()).granted : false
  },
  async daily(date) {
    return isNative() ? (await aosUsage.daily({ date })).entries : []
  },
}

export async function openUsageSettings(): Promise<void> {
  if (isNative()) await aosUsage.openSettings()
}

export async function cancelAlarm(): Promise<void> {
  if (isNative()) await aosAlarm.cancel()
}

/** Call after pairing and whenever a setting changes. */
export async function configureBackground(s: AppSettings): Promise<void> {
  if (!isNative()) return
  await aosSync.configure({
    baseUrl: s.baseUrl,
    token: s.token,
    deviceName: s.deviceName,
    alarmFromPlan: s.alarmFromPlan,
    alarmMode: s.alarmMode,
    usageUpload: s.usageUpload,
  })
}
