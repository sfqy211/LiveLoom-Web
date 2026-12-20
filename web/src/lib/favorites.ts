import { useSyncExternalStore } from "react"

const KEY = "liveloom:favorite-streamers"
const CHANGE = "liveloom:favorites-changed"

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh)
  window.addEventListener(CHANGE, refresh)
  return () => {
    window.removeEventListener("storage", refresh)
    window.removeEventListener(CHANGE, refresh)
  }
}

function read() {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function decode(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]")
    return Array.isArray(value) ? value.filter((uid) => typeof uid === "string") : []
  } catch {
    return []
  }
}

export function useFavorites() {
  return decode(useSyncExternalStore(subscribe, read))
}

export function toggleFavorite(uid: string) {
  const current = new Set(decode(read()))
  if (current.has(uid)) current.delete(uid)
  else current.add(uid)
  try {
    localStorage.setItem(KEY, JSON.stringify([...current]))
    window.dispatchEvent(new Event(CHANGE))
    return true
  } catch {
    return false
  }
}
