/** Small key-value port so the logic is testable without a WebView. */
export interface KeyValue {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

export function memoryStore(initial: Record<string, string> = {}): KeyValue {
  const data = new Map(Object.entries(initial))
  return {
    get: (k) => data.get(k) ?? null,
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
  }
}

/** The WebView's localStorage; falls back to memory when it is blocked. */
export function browserStore(): KeyValue {
  try {
    const ls = window.localStorage
    ls.getItem('aos.probe')
    return {
      get: (k) => ls.getItem(k),
      set: (k, v) => ls.setItem(k, v),
      remove: (k) => ls.removeItem(k),
    }
  } catch {
    return memoryStore()
  }
}

export function readJson<T>(kv: KeyValue, key: string, fallback: T): T {
  const text = kv.get(key)
  if (text === null) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export function writeJson(kv: KeyValue, key: string, value: unknown): void {
  kv.set(key, JSON.stringify(value))
}
