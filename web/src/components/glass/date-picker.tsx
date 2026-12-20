import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { CalendarDays } from "lucide-react"
import { useState } from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { zhCN } from "date-fns/locale"
import { Calendar } from "@/components/ui/calendar"
import { formatDayLabel, fromDateInput, toDateInput } from "@/lib/format"
import { GlassLayer } from "./glass-layer"
import { ChromeButton } from "./chrome-button"

export interface DatePickerProps {
  /** 选中的归档日期，北京时间 YYYY-MM-DD；没有按日期筛选时为 undefined。 */
  value?: string
  onChange: (day: string | undefined) => void
  className?: string
}

function shiftDay(day: string, offset: number): string | undefined {
  const date = fromDateInput(day)
  if (!date) return undefined
  // 用本地日历字段做加减，不经过时间戳，不受夏令时影响。
  return toDateInput(new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset))
}

const quickButton =
  "inline-flex min-h-11 items-center rounded-full px-2 sm:px-3 text-subhead font-medium text-tint " +
  "transition-colors hover:bg-row-hover active:bg-row-active disabled:text-label-disabled " +
  "disabled:hover:bg-transparent"

/** 北京时间的「今天」。弹层每次打开都会刷新，标签页跨过零点也不会停在昨天。 */
let todayCache = formatArchiveDay(Date.now())

/**
 * 按归档日期筛选。日历里的一天就是后端的 date 参数（北京时间），
 * 所以只做日历字段的换算，不涉及时区。
 */
export function DatePicker({ value, onChange, className }: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState<Date | undefined>(() => fromDateInput(value))
  const [today, setToday] = useState(todayCache)
  const todayDate = fromDateInput(today)
  const selected = fromDateInput(value)
  const yesterday = shiftDay(today, -1)

  const pick = (day: string | undefined) => {
    onChange(day)
    setOpen(false)
  }

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) return
        // 每次打开都回到选中的那个月，没选就由日历自己定
        todayCache = formatArchiveDay(Date.now())
        setToday(todayCache)
        setMonth(selected)
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <ChromeButton
          variant="glass"
          aria-pressed={Boolean(selected)}
          icon={<CalendarDays />}
          aria-label={selected ? `按日期筛选，当前选中 ${formatDayLabel(value ?? "")}` : "按日期筛选"}
          className={className}
        >
          {selected ? formatDayLabel(value ?? "") : "日期"}
        </ChromeButton>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          asChild
          align="end"
          sideOffset={10}
          collisionPadding={12}
          aria-label="选择日期"
        >
          <div className="chrome-surface relative z-50 w-auto max-w-[calc(100vw-24px)] rounded-3xl">
            <GlassLayer frosted />
            <div className="flex max-h-[var(--radix-popover-content-available-height)] flex-col gap-1 overflow-auto p-2.5">
              <div className="flex items-center gap-1 px-1 pt-0.5">
                <span className="mr-auto pl-2 text-footnote text-label-secondary">日期按北京时间</span>
                <button type="button" className={quickButton} onClick={() => pick(today)}>
                  今天
                </button>
                <button type="button" className={quickButton} onClick={() => pick(yesterday)}>
                  昨天
                </button>
                <button
                  type="button"
                  className={quickButton}
                  disabled={!selected}
                  onClick={() => pick(undefined)}
                >
                  清除
                </button>
              </div>
              <Calendar
                mode="single"
                month={month}
                onMonthChange={setMonth}
                selected={selected}
                onSelect={(date) => pick(date ? toDateInput(date) : undefined)}
                disabled={todayDate ? { after: todayDate } : undefined}
                endMonth={todayDate}
                today={todayDate}
                locale={zhCN}
                autoFocus
                className="bg-transparent p-2 [--cell-size:min(2.75rem,10.8vw)]"
              />
            </div>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
