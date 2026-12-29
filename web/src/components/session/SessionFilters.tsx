import { useEffect, useEffectEvent, useState, type ReactNode } from "react"
import { X } from "lucide-react"
import { ChromeButton, SearchField } from "@/components/glass"
import type { EventSearch } from "@/lib/api"
import { formatDay, formatTime } from "@/lib/format"
import type { TimeRange } from "./SessionHeat"

const FILTER_DELAY_MS = 250

interface Props {
  value: string
  onChange: (value: string) => void
  search: EventSearch
  range?: TimeRange
  onSearch: (search: EventSearch) => void
  onClearTime: () => void
  categoryTabs?: ReactNode
  actions?: ReactNode
}

function timeLabel({ fromMs, toMs }: TimeRange) {
  const nextDay = formatDay(fromMs) !== formatDay(toMs)
  const stamp = (time: number) => (nextDay ? formatDay(time).slice(5) + " " : "") + formatTime(time, false)
  return `${stamp(fromMs)}–${stamp(toMs)}`
}

export function SessionFilters({ value, onChange, search, range, onSearch, onClearTime, categoryTabs, actions }: Props) {
  const applied = search.author ?? search.q ?? ""
  const [composing, setComposing] = useState(false)
  const term = value.trim()
  const apply = useEffectEvent(() => {
    if (!composing && term !== applied) onSearch(term ? { q: term } : {})
  })

  useEffect(() => {
    if (composing || term === applied) return
    const timer = window.setTimeout(apply, term ? FILTER_DELAY_MS : 0)
    return () => window.clearTimeout(timer)
  }, [term, applied, composing])

  function clear() {
    onChange("")
    if (applied) onSearch({})
  }

  return (
    <div className="@container flex min-w-0 flex-col gap-2.5">
      <div role="group" aria-label="场次筛选与阅读操作" className="session-toolbar">
        <div className="session-search" onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
          <SearchField
            aria-label="搜索弹幕、昵称、字幕和 AI 解析"
            placeholder="筛选弹幕、昵称、字幕、AI 解析"
            value={value}
            onChange={next => {
              if (next || composing) onChange(next)
              else clear()
            }}
            onSubmit={() => {
              if (term && term !== applied) onSearch({ q: term })
            }}
          />
        </div>
        {categoryTabs}
        {actions}
      </div>
      {(range || search.author) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-0.5" role="group" aria-label="当前筛选">
          {range && (
            <ChromeButton size="sm" icon={<X />} className="shrink-0" aria-label="取消时间筛选" onClick={onClearTime}>
              {timeLabel(range)}
            </ChromeButton>
          )}
          {applied && (
            <ChromeButton size="sm" icon={<X />} className="min-w-0 max-w-full [&>span:last-child]:truncate"
              aria-label="取消搜索" title={applied} onClick={clear}>
              {search.author ? "只看 " : ""}{applied}
            </ChromeButton>
          )}
        </div>
      )}
    </div>
  )
}
