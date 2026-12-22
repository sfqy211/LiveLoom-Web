import { useState } from "react"
import { RotateCcw, X } from "lucide-react"
import { ChromeButton, SearchField } from "@/components/glass"
import type { EventSearch, SessionDetail } from "@/lib/api"
import { formatDay, formatTime } from "@/lib/format"
import type { TimeRange } from "./SessionHeat"

interface Props {
  search: EventSearch
  range?: TimeRange
  onSearch: (search: EventSearch) => void
  onClearTime: () => void
}

function timeLabel({ fromMs, toMs }: TimeRange) {
  const nextDay = formatDay(fromMs) !== formatDay(toMs)
  const stamp = (time: number) => (nextDay ? formatDay(time).slice(5) + " " : "") + formatTime(time, false)
  return `${stamp(fromMs)}–${stamp(toMs)}`
}

export function SessionFilters({ search, range, onSearch, onClearTime }: Props) {
  const [author, setAuthor] = useState(search.author ?? "")
  const [keyword, setKeyword] = useState(search.keyword ?? "")
  const submit = () => onSearch({ author: author.trim() || undefined, keyword: keyword.trim() || undefined })

  return (
    <div className="flex flex-col gap-2">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <SearchField
          className="col-span-full sm:col-span-1"
          aria-label="搜索本场弹幕"
          placeholder="搜索弹幕"
          value={keyword}
          onSubmit={submit}
          onChange={(value) => {
            setKeyword(value)
            if (!value && search.keyword) onSearch({ author: search.author })
          }}
        />
        <SearchField
          aria-label="用户名或 UID"
          placeholder="用户名或 UID"
          value={author}
          onSubmit={submit}
          onChange={(value) => {
            setAuthor(value)
            if (!value && search.author) onSearch({ keyword: search.keyword })
          }}
        />
        <ChromeButton variant="filled" onClick={submit}>搜索</ChromeButton>
      </div>
      {(range || search.author || search.keyword) && (
        <div className="flex flex-wrap items-center gap-2 text-footnote text-label-secondary">
          {range && (
            <ChromeButton size="sm" icon={<X />} aria-label="取消时间筛选" onClick={onClearTime}>
              {timeLabel(range)} · 取消时间筛选
            </ChromeButton>
          )}
          {search.author && <span className="max-w-full break-all">用户 {search.author}</span>}
          {search.keyword && <span className="max-w-full break-all">关键词「{search.keyword}」</span>}
          {(search.author || search.keyword) && (
            <ChromeButton size="sm" variant="bare" icon={<RotateCcw />} onClick={() => onSearch({})}>
              清除搜索条件
            </ChromeButton>
          )}
        </div>
      )}
    </div>
  )
}

export function ReadingStats({ session, filtered }: {
  session: SessionDetail
  filtered: boolean
}) {
  if (!session.heat || (session.heat.length && session.heat[0].chats === undefined)) return null
  let chats = 0
  let entries = 0
  let likes = 0
  let spend = 0
  for (const point of session.heat) {
    chats += point.chats ?? 0
    entries += point.entries ?? 0
    likes += point.likes ?? 0
    spend += point.spend_milli_yuan ?? 0
  }
  const cumulative = filtered ? null : session.likes
  const amount = (spend / 1000).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 3 })
  const items = [
    { label: "消费", value: "¥" + amount, title: "付费礼物、上舰和醒目留言的归档金额合计" },
    { label: "进场", value: entries.toLocaleString("zh-CN"), title: "进场事件次数" },
    { label: cumulative != null ? "累计点赞" : "记录点赞", value: (cumulative ?? likes).toLocaleString("zh-CN"),
      title: cumulative != null ? "直播间累计点赞数" : "已采集的逐条点赞次数之和" },
    { label: "弹幕", value: chats.toLocaleString("zh-CN"), title: "普通弹幕条数" },
  ]
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-y border-separator py-2 text-footnote text-label-secondary">
      <span className="font-medium">{filtered ? "筛选统计" : "全场统计"}</span>
      <dl aria-label={filtered ? "筛选结果统计" : "全场统计"} className="grid w-full grid-cols-2 gap-x-3 gap-y-1 sm:flex sm:w-auto sm:flex-wrap sm:gap-x-5">
        {items.map((item) => (
          <div key={item.label} className="flex items-baseline gap-1.5" title={item.title}>
            <dt>{item.label}</dt>
            <dd className="font-semibold tabular-nums text-label">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
