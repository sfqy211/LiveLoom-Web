import { useSyncExternalStore } from "react"

const KEY = "liveloom:recent-streamers"
const CHANGE = "liveloom:recent-streamers-changed"
const MAX_RECENT = 12

const EMPTY: string[] = []
let cachedRaw: string | null = null
let cachedList: string[] = EMPTY

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh)
  window.addEventListener(CHANGE, refresh)
  return () => {
    window.removeEventListener("storage", refresh)
    window.removeEventListener(CHANGE, refresh)
  }
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function decode(raw: string | null): string[] {
  if (!raw) return EMPTY
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return EMPTY
    const seen = new Set<string>()
    const list: string[] = []
    for (const item of value) {
      if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
        seen.add(item)
        list.push(item)
      }
      if (list.length >= MAX_RECENT) break
    }
    return list.length > 0 ? list : EMPTY
  } catch {
    return EMPTY
  }
}

function readSnapshot(): string[] {
  const raw = readRaw()
  if (raw === cachedRaw) return cachedList
  cachedRaw = raw
  cachedList = decode(raw)
  return cachedList
}

export function useRecentStreamers(): readonly string[] {
  return useSyncExternalStore(subscribe, readSnapshot)
}

export function recordRecentStreamer(uid: string): boolean {
  const trimmed = uid.trim()
  if (!trimmed) return false
  const current = decode(readRaw())
  if (current[0] === trimmed) return true
  const next = [trimmed, ...current.filter((item) => item !== trimmed)].slice(0, MAX_RECENT)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(CHANGE))
    return true
  } catch {
    return false
  }
}

export function clearRecentStreamers(): boolean {
  try {
    localStorage.removeItem(KEY)
    window.dispatchEvent(new Event(CHANGE))
    return true
  } catch {
    return false
  }
}
