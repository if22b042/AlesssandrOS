import type { WeatherData, WeatherDay, WeatherHour } from '../../main/wiring/types'

/** WMO weather codes (Open-Meteo) in words. */
export function conditionText(code: number): string {
  if (code === 0) return 'Clear'
  if (code === 1) return 'Mostly clear'
  if (code === 2) return 'Partly cloudy'
  if (code === 3) return 'Overcast'
  if (code === 45 || code === 48) return 'Fog'
  if (code >= 51 && code <= 57) return 'Drizzle'
  if (code === 61 || code === 63 || code === 65 || code === 66 || code === 67) return code === 61 ? 'Light rain' : code === 65 ? 'Heavy rain' : 'Rain'
  if (code >= 71 && code <= 77) return 'Snow'
  if (code >= 80 && code <= 82) return 'Rain showers'
  if (code === 85 || code === 86) return 'Snow showers'
  if (code >= 95) return 'Thunderstorm'
  return 'Unsettled'
}

export function temperatureText(value: number): string {
  return `${Math.round(value)}`
}

export function precipitationText(probability: number): string {
  return `${Math.round(probability)}% rain`
}

/** The next `count` hours from `now` (an hour that already started still counts). */
export function nextHours(hourly: readonly WeatherHour[], now: Date, count = 12): WeatherHour[] {
  const from = now.getTime() - 60 * 60 * 1000 + 1
  return hourly.filter((h) => new Date(h.time).getTime() >= from).slice(0, count)
}

/** Today is shown as "now", so the outlook is the next three days after today. */
export function outlook(daily: readonly WeatherDay[], today: string, count = 3): WeatherDay[] {
  return daily.filter((d) => d.date > today).slice(0, count)
}

export function hourLabel(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

export function weekdayLabel(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${date}T12:00:00Z`))
}

export function viennaDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export const RAIN_THRESHOLD = 50

/** Rain advice for the coming hours; null when it stays dry. */
export function rainSuggestion(hours: readonly WeatherHour[]): string | null {
  const wet = hours.find((h) => h.precipitationProbability >= RAIN_THRESHOLD)
  if (!wet) return null
  return `Rain is likely from ${hourLabel(wet.time)} (${Math.round(wet.precipitationProbability)}%). Plan outdoor blocks before then.`
}

export function updatedText(data: Pick<WeatherData, 'fetchedAt'>): string {
  return `Updated ${hourLabel(data.fetchedAt)}`
}
