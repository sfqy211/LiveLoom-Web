import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Maximize2,
  Play,
  RotateCcw,
  Save,
  Search,
  Sparkles,
} from "lucide-react"
import { useMemo, useState } from "react"

type StyleId = "current" | "shadcn-linear" | "mantine" | "arco" | "editorial"

interface StylePreset {
  id: StyleId
  name: string
  subtitle: string
  radiusLabel: string
  bundleCost: string
  migrationCost: string
  recommendation: string
  summary: string
  usesNativeControls: boolean
  shell: string
  header: string
  input: string
  selectTrigger: string
  segmentTrack: string
  segmentActive: string
  segmentIdle: string
  btnPrimary: string
  btnSecondary: string
  btnGhost: string
  btnDisabled: string
  badgeAccent: string
  badgeNeutral: string
  tableWrap: string
  tableHead: string
  tableCell: string
  tableRow: string
  scrollWrap: string
  formWrap: string
  controlHeight: string
  metaTone: string
}

const PRESETS: ReadonlyArray<StylePreset> = [
  {
    id: "current",
    name: "当前风格",
    subtitle: "999px 大圆角液态玻璃 + 原生下拉/滚动条",
    radiusLabel: "圆角 24px / 999px",
    bundleCost: "0 KB（现状）",
    migrationCost: "基准",
    recommendation: "现状对照",
    summary: "视觉柔和，但大胶囊占空间、表格密度偏低，部分表单仍暴露浏览器原生控件。",
    usesNativeControls: true,
    shell: "rounded-[24px] border border-separator bg-material/80 shadow-card",
    header: "border-b border-separator",
    input: "rounded-full border border-separator bg-fill/70 text-label placeholder:text-label-tertiary focus:border-tint",
    selectTrigger: "rounded-full border border-separator bg-fill/70 text-label px-3.5 text-sm",
    segmentTrack: "rounded-full border border-separator bg-fill/60 p-1",
    segmentActive: "rounded-full bg-material-raised text-label shadow-sm",
    segmentIdle: "rounded-full text-label-secondary hover:text-label",
    btnPrimary: "rounded-full bg-tint text-background px-4 hover:opacity-90",
    btnSecondary: "rounded-full bg-fill text-label px-4 hover:bg-row-hover",
    btnGhost: "rounded-full text-label-secondary px-3 hover:bg-fill/70 hover:text-label",
    btnDisabled: "rounded-full bg-fill/50 text-label-disabled px-4 cursor-not-allowed",
    badgeAccent: "rounded-full bg-tint/15 text-tint px-2.5 py-0.5 text-xs font-medium",
    badgeNeutral: "rounded-full bg-fill text-label-secondary px-2.5 py-0.5 text-xs",
    tableWrap: "rounded-[20px] border border-separator bg-background/40 overflow-hidden",
    tableHead: "bg-fill/50 text-label-secondary text-xs",
    tableCell: "px-4 py-3 border-b border-separator/70",
    tableRow: "hover:bg-row-hover/60 transition-colors",
    scrollWrap: "rounded-[20px] border border-separator bg-background/40",
    formWrap: "rounded-[20px] border border-separator bg-fill/35 p-4",
    controlHeight: "h-9",
    metaTone: "text-label-secondary",
  },
  {
    id: "shadcn-linear",
    name: "shadcn/ui · Linear 风",
    subtitle: "6–8px 利落小圆角 + Radix 下拉与细滚动条",
    radiusLabel: "圆角 6px / 8px",
    bundleCost: "0 KB（已安装）",
    migrationCost: "低（仅改样式层与替换 select）",
    recommendation: "★★★★★ 最推荐",
    summary: "沿用项目现有 Radix + Tailwind 体系，仅收紧圆角与边框层级，前后台和 469 项测试无缝兼容。",
    usesNativeControls: false,
    shell: "rounded-xl border border-separator bg-card/90 shadow-sm",
    header: "border-b border-separator",
    input: "rounded-md border border-separator bg-background text-label placeholder:text-label-tertiary focus:border-tint focus:ring-1 focus:ring-tint/30",
    selectTrigger: "rounded-md border border-separator bg-background text-label shadow-xs hover:bg-fill/50",
    segmentTrack: "rounded-md border border-separator bg-fill/70 p-0.5",
    segmentActive: "rounded-[4px] bg-background text-label shadow-xs ring-1 ring-separator/60",
    segmentIdle: "rounded-[4px] text-label-secondary hover:text-label",
    btnPrimary: "rounded-md bg-label text-background px-3.5 font-medium hover:opacity-90",
    btnSecondary: "rounded-md border border-separator bg-background text-label px-3.5 hover:bg-fill/70",
    btnGhost: "rounded-md text-label-secondary px-2.5 hover:bg-fill/60 hover:text-label",
    btnDisabled: "rounded-md border border-separator/50 bg-fill/40 text-label-disabled px-3.5 cursor-not-allowed",
    badgeAccent: "rounded-md border border-tint/25 bg-tint/10 text-tint px-2 py-0.5 text-[11px] font-medium",
    badgeNeutral: "rounded-md border border-separator bg-fill/50 text-label-secondary px-2 py-0.5 text-[11px]",
    tableWrap: "rounded-lg border border-separator bg-background/70 overflow-hidden",
    tableHead: "bg-fill/45 text-label-secondary text-xs border-b border-separator",
    tableCell: "px-3.5 py-2.5 border-b border-separator/60",
    tableRow: "hover:bg-fill/45 transition-colors",
    scrollWrap: "rounded-lg border border-separator bg-background/70",
    formWrap: "rounded-lg border border-separator bg-fill/25 p-4",
    controlHeight: "h-8",
    metaTone: "text-tint",
  },
  {
    id: "mantine",
    name: "Mantine 风格",
    subtitle: "8px 温和工具风 + 柔色填充按钮与轻阴影",
    radiusLabel: "圆角 8px / 12px",
    bundleCost: "+ ~90 KB gzip",
    migrationCost: "高（新增整套 UI 框架与样式）",
    recommendation: "★★★☆ 备选",
    summary: "交互组件开箱即用、亲和力强；但需引入第二套组件体系，与现有 Radix/Tailwind 存在重叠。",
    usesNativeControls: false,
    shell: "rounded-xl border border-separator/80 bg-card shadow-md",
    header: "border-b border-separator/80 bg-fill/20",
    input: "rounded-lg border border-transparent bg-fill/90 text-label placeholder:text-label-tertiary focus:border-tint focus:bg-background",
    selectTrigger: "rounded-lg border border-transparent bg-fill/90 text-label hover:bg-fill",
    segmentTrack: "rounded-lg bg-fill p-1",
    segmentActive: "rounded-md bg-tint text-background shadow-sm",
    segmentIdle: "rounded-md text-label-secondary hover:text-label",
    btnPrimary: "rounded-lg bg-tint text-background px-4 font-medium shadow-xs hover:brightness-105",
    btnSecondary: "rounded-lg bg-tint/14 text-tint px-4 font-medium hover:bg-tint/20",
    btnGhost: "rounded-lg text-label-secondary px-3 hover:bg-fill/80 hover:text-label",
    btnDisabled: "rounded-lg bg-fill/70 text-label-disabled px-4 cursor-not-allowed",
    badgeAccent: "rounded-md bg-tint/16 text-tint px-2.5 py-0.5 text-[11px] font-semibold",
    badgeNeutral: "rounded-md bg-fill text-label-secondary px-2.5 py-0.5 text-[11px] font-medium",
    tableWrap: "rounded-xl border border-separator/70 bg-background/80 overflow-hidden shadow-xs",
    tableHead: "bg-fill/60 text-label text-xs font-semibold",
    tableCell: "px-4 py-3 border-b border-separator/50",
    tableRow: "even:bg-fill/18 hover:bg-tint/8 transition-colors",
    scrollWrap: "rounded-xl border border-separator/70 bg-background/80",
    formWrap: "rounded-xl bg-fill/45 p-4",
    controlHeight: "h-9",
    metaTone: "text-label-secondary",
  },
  {
    id: "arco",
    name: "Arco / AntD 风格",
    subtitle: "4px 紧凑中后台风 + 框线表头与高信息密度",
    radiusLabel: "圆角 2px / 4px",
    bundleCost: "+ ~140 KB gzip",
    migrationCost: "高（组件 API 全量替换）",
    recommendation: "★★☆☆ 偏后台",
    summary: "适合纯数据后台和强表单场景；但放到公开直播归档前台会明显偏「企业管理系统」气质。",
    usesNativeControls: false,
    shell: "rounded-[4px] border border-separator bg-card",
    header: "border-b border-separator bg-fill/40",
    input: "rounded-[2px] border border-separator bg-background text-label placeholder:text-label-tertiary focus:border-tint",
    selectTrigger: "rounded-[2px] border border-separator bg-background text-label hover:border-tint/70",
    segmentTrack: "rounded-[2px] border border-separator bg-fill/60 p-0.5",
    segmentActive: "rounded-[2px] bg-tint text-background",
    segmentIdle: "rounded-[2px] text-label-secondary hover:bg-fill hover:text-label",
    btnPrimary: "rounded-[2px] bg-tint text-background px-3.5 font-medium hover:brightness-105",
    btnSecondary: "rounded-[2px] border border-separator bg-fill/50 text-label px-3.5 hover:border-tint hover:text-tint",
    btnGhost: "rounded-[2px] text-tint px-2.5 hover:bg-tint/10",
    btnDisabled: "rounded-[2px] border border-separator bg-fill/30 text-label-disabled px-3.5 cursor-not-allowed",
    badgeAccent: "rounded-[2px] border border-tint/35 bg-tint/10 text-tint px-1.5 py-0.5 text-[11px]",
    badgeNeutral: "rounded-[2px] border border-separator bg-fill/60 text-label-secondary px-1.5 py-0.5 text-[11px]",
    tableWrap: "rounded-[2px] border border-separator bg-background overflow-hidden",
    tableHead: "bg-fill/75 text-label text-xs font-semibold border-b border-separator",
    tableCell: "px-3 py-2 border-b border-r border-separator/70 last:border-r-0",
    tableRow: "hover:bg-tint/6 transition-colors",
    scrollWrap: "rounded-[2px] border border-separator bg-background",
    formWrap: "rounded-[2px] border border-separator bg-fill/25 p-3.5",
    controlHeight: "h-8",
    metaTone: "text-label-secondary",
  },
  {
    id: "editorial",
    name: "极简直角编辑风",
    subtitle: "2px 极简边框 + 细分割线与排印秩序",
    radiusLabel: "圆角 0px / 2px",
    bundleCost: "0 KB（已安装）",
    migrationCost: "低（仅改 CSS Token）",
    recommendation: "★★★★☆ 适合前台",
    summary: "完全脱离大圆角和玻璃堆砌，靠留白和 1px 细线建立高级杂志/音乐目录感，零额外依赖。",
    usesNativeControls: false,
    shell: "rounded-[2px] border border-separator bg-background/95",
    header: "border-b border-label/20",
    input: "rounded-none border-0 border-b border-label/30 bg-transparent text-label placeholder:text-label-tertiary focus:border-label",
    selectTrigger: "rounded-[2px] border border-label/25 bg-transparent text-label hover:border-label/60",
    segmentTrack: "border-b border-separator gap-4 bg-transparent p-0",
    segmentActive: "rounded-none border-b-2 border-label pb-1.5 text-label font-semibold",
    segmentIdle: "rounded-none border-b-2 border-transparent pb-1.5 text-label-secondary hover:text-label",
    btnPrimary: "rounded-[2px] bg-label text-background px-4 font-medium hover:opacity-85",
    btnSecondary: "rounded-[2px] border border-label/35 bg-transparent text-label px-4 hover:bg-label hover:text-background transition-colors",
    btnGhost: "rounded-[2px] text-label-secondary px-2 underline-offset-4 hover:text-label hover:underline",
    btnDisabled: "rounded-[2px] border border-separator text-label-disabled px-4 cursor-not-allowed",
    badgeAccent: "rounded-none border-b border-tint text-tint px-1 py-0.5 text-[11px] font-medium",
    badgeNeutral: "rounded-none bg-fill/70 text-label-secondary px-1.5 py-0.5 text-[11px]",
    tableWrap: "rounded-none border-y border-label/20 bg-transparent overflow-hidden",
    tableHead: "border-b border-label/20 text-label-secondary text-[11px] uppercase tracking-wider",
    tableCell: "px-3 py-3 border-b border-separator/70",
    tableRow: "hover:bg-fill/35 transition-colors",
    scrollWrap: "rounded-none border-y border-label/20 bg-transparent",
    formWrap: "rounded-none border-t border-separator pt-4",
    controlHeight: "h-8",
    metaTone: "text-label-secondary",
  },
]

const SAMPLE_SONGS = [
  { id: "1", title: "晴天", artist: "周杰伦", language: "国语", tag: "流行", count: 14, last: "2026-12-28", featured: true },
  { id: "2", title: "Lemon", artist: "米津玄师", language: "日语", tag: "动漫", count: 9, last: "2026-12-25", featured: false },
  { id: "3", title: "夜曲", artist: "周杰伦", language: "国语", tag: "怀旧", count: 7, last: "2026-12-22", featured: true },
  { id: "4", title: "打上花火", artist: "DAOKO × 米津玄师", language: "日语", tag: "合唱", count: 5, last: "2026-12-18", featured: false },
  { id: "5", title: "小半", artist: "陈粒", language: "国语", tag: "民谣", count: 4, last: "2026-12-12", featured: false },
  { id: "6", title: "红豆", artist: "王菲", language: "国语", tag: "抒情", count: 3, last: "2026-12-03", featured: false },
]

const SAMPLE_DANMAKU = [
  { time: "23:27:08", user: "海风吹过", text: "晚上好！今天有歌回吗" },
  { time: "23:27:19", user: "柠檬薄荷", text: "点歌 晴天！前排蹲一个" },
  { time: "23:28:02", user: "晚安小熊", text: "刚下班赶上了好耶" },
  { time: "23:29:15", user: "星轨漫游", text: "这个新封面好可爱" },
  { time: "23:31:40", user: "青柠汽水", text: "想听 Lemon 副歌那一段" },
  { time: "23:33:12", user: "北极星", text: "声音今天状态好好" },
  { time: "23:35:44", user: "白桃乌龙", text: "录播组辛苦了！" },
  { time: "23:38:01", user: "半夏微凉", text: "这一段和声太稳了吧" },
  { time: "23:40:26", user: "橘子汽水", text: "再来一首夜曲可以吗" },
  { time: "23:42:55", user: "长夜未央", text: "耳朵怀孕了" },
  { time: "23:45:10", user: "浅眠猫", text: "睡前必备歌单" },
  { time: "23:47:31", user: "雾岛听雨", text: "打 call 打 call！" },
  { time: "23:49:18", user: "可可豆", text: "下次直播大概什么时候呀" },
  { time: "23:51:04", user: "微光", text: "辛苦了，晚安好梦" },
]

function StyleSampleCard({
  preset,
  availablePresets,
  onSelectPreset,
  label,
}: {
  preset: StylePreset
  availablePresets: ReadonlyArray<StylePreset>
  onSelectPreset: (id: StyleId) => void
  label?: string
}) {
  const [segment, setSegment] = useState<"all" | "featured" | "recent">("all")
  const [language, setLanguage] = useState<string>("all")
  const [query, setQuery] = useState("")
  const [displayMode, setDisplayMode] = useState<string>("paginated")
  const [pageSize, setPageSize] = useState("30")
  const [remark, setRemark] = useState("支持粉丝点歌，标注「招牌」置顶展示")

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return SAMPLE_SONGS.filter((song) => {
      if (segment === "featured" && !song.featured) return false
      if (language !== "all" && song.language !== language) return false
      if (q && !`${song.title} ${song.artist} ${song.tag}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [query, segment, language])

  const isEditorial = preset.id === "editorial"

  return (
    <article className={cn("flex min-w-0 flex-col overflow-hidden", preset.shell)}>
      {/* 卡片顶部：方案切换与评估指标 */}
      <div className={cn("flex flex-col gap-3 p-4", preset.header)}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {label ? (
                <span className="text-[11px] font-medium uppercase tracking-wider text-label-tertiary">
                  {label}
                </span>
              ) : null}
              <span className={preset.badgeAccent}>{preset.recommendation}</span>
            </div>
            <h3 className="mt-1 text-base font-semibold text-label">{preset.name}</h3>
            <p className="mt-0.5 text-xs text-label-secondary">{preset.subtitle}</p>
          </div>
          <Select value={preset.id} onValueChange={(value) => onSelectPreset(value as StyleId)}>
            <SelectTrigger size="sm" className={cn("w-44 shrink-0 text-xs", preset.selectTrigger)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {availablePresets.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-label-secondary">
          <span>{preset.radiusLabel}</span>
          <span>体积：{preset.bundleCost}</span>
          <span className={preset.metaTone}>改造成本：{preset.migrationCost}</span>
        </div>
        <p className="text-xs leading-relaxed text-label-secondary">{preset.summary}</p>
      </div>

      {/* 示例业务区 */}
      <div className="flex flex-col gap-5 p-4">
        {/* 1. 搜索、下拉、分段切换与按钮 */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-medium text-label-tertiary">
              1. 筛选栏与按钮{preset.usesNativeControls ? "（原生 select）" : "（Radix 自定义 Select）"}
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-40 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-label-tertiary" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索歌名、歌手..."
                className={cn("w-full pl-8 pr-3 text-xs outline-none transition", preset.controlHeight, preset.input)}
              />
            </div>

            {preset.usesNativeControls ? (
              <select
                aria-label="筛选语种（原生）"
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                className={cn("cursor-pointer outline-none", preset.controlHeight, preset.selectTrigger)}
              >
                <option value="all">全部语种</option>
                <option value="国语">国语</option>
                <option value="日语">日语</option>
              </select>
            ) : (
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger className={cn("w-28 text-xs", preset.controlHeight, preset.selectTrigger)}>
                  <SelectValue placeholder="语种" />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">全部语种</SelectItem>
                  <SelectItem value="国语">国语</SelectItem>
                  <SelectItem value="日语">日语</SelectItem>
                </SelectContent>
              </Select>
            )}

            <div className={cn("inline-flex items-center text-xs", preset.segmentTrack)}>
              {([
                { value: "all", label: "全部" },
                { value: "featured", label: "招牌" },
                { value: "recent", label: "最近" },
              ] as const).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setSegment(item.value)}
                  className={cn(
                    "cursor-pointer px-2.5 py-1 transition",
                    segment === item.value ? preset.segmentActive : preset.segmentIdle,
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button type="button" className={cn("inline-flex cursor-pointer items-center gap-1.5 transition", preset.controlHeight, preset.btnPrimary)}>
              <Sparkles className="size-3.5" />
              主操作
            </button>
            <button type="button" className={cn("inline-flex cursor-pointer items-center gap-1.5 transition", preset.controlHeight, preset.btnSecondary)}>
              次操作
            </button>
            <button type="button" className={cn("inline-flex cursor-pointer items-center gap-1.5 transition", preset.controlHeight, preset.btnGhost)}>
              文字按钮
            </button>
            <button type="button" disabled className={cn("inline-flex items-center gap-1.5", preset.controlHeight, preset.btnDisabled)}>
              禁用
            </button>
          </div>
        </section>

        {/* 2. 歌单表格 */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-medium text-label-tertiary">2. 数据表格（鱼鸽鸽歌单示例）</h4>
            <span className="text-[11px] tabular-nums text-label-tertiary">共 {rows.length} 条</span>
          </div>

          <div className={cn("overflow-x-auto", preset.tableWrap)}>
            <table className="w-full border-collapse text-left text-xs">
              <thead className={preset.tableHead}>
                <tr>
                  <th className={preset.tableCell}>歌名</th>
                  <th className={preset.tableCell}>歌手</th>
                  <th className={preset.tableCell}>语种 / 标签</th>
                  <th className={cn(preset.tableCell, "text-right")}>次数</th>
                  <th className={cn(preset.tableCell, "hidden sm:table-cell")}>最近演唱</th>
                  <th className={cn(preset.tableCell, "text-right")}>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((song) => (
                  <tr key={song.id} className={preset.tableRow}>
                    <td className={cn(preset.tableCell, "font-medium text-label")}>
                      <span className="inline-flex items-center gap-1.5">
                        {song.title}
                        {song.featured ? <span className={preset.badgeAccent}>招牌</span> : null}
                      </span>
                    </td>
                    <td className={cn(preset.tableCell, "text-label-secondary")}>{song.artist}</td>
                    <td className={preset.tableCell}>
                      <span className="inline-flex flex-wrap gap-1">
                        <span className={preset.badgeNeutral}>{song.language}</span>
                        <span className={preset.badgeNeutral}>{song.tag}</span>
                      </span>
                    </td>
                    <td className={cn(preset.tableCell, "text-right tabular-nums text-label")}>{song.count}</td>
                    <td className={cn(preset.tableCell, "hidden tabular-nums text-label-secondary sm:table-cell")}>
                      {song.last}
                    </td>
                    <td className={cn(preset.tableCell, "text-right")}>
                      <button
                        type="button"
                        className={cn("inline-flex cursor-pointer items-center gap-1 py-0.5 text-xs", preset.btnGhost)}
                      >
                        <Play className="size-3" />
                        回看
                      </button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-xs text-label-tertiary">
                      没有匹配的歌曲
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            <div className="flex items-center justify-between px-3 py-2 text-[11px] text-label-secondary">
              <span className="tabular-nums">第 1 / 17 页 · 每页 30 条</span>
              <div className="flex items-center gap-1">
                <button type="button" disabled className={cn("inline-flex size-6 items-center justify-center", preset.btnDisabled, "px-0")}>
                  <ChevronLeft className="size-3.5" />
                </button>
                <button type="button" className={cn("inline-flex size-6 cursor-pointer items-center justify-center", preset.btnSecondary, "px-0")}>
                  <ChevronRight className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 3. 滚动列表（原生滚动条 vs Radix ScrollArea） */}
        <section className="space-y-2">
          <h4 className="text-xs font-medium text-label-tertiary">
            3. 滚动列表{preset.usesNativeControls ? "（默认滚动条）" : "（自定义细滚动条）"}
          </h4>

          {preset.usesNativeControls ? (
            <div className={cn("h-40 overflow-y-auto", preset.scrollWrap)}>
              <ul className="divide-y divide-separator/60 text-xs">
                {SAMPLE_DANMAKU.map((item) => (
                  <li key={item.time} className="flex items-baseline gap-2.5 px-3 py-2">
                    <span className="shrink-0 tabular-nums text-label-tertiary">{item.time}</span>
                    <span className="shrink-0 font-medium text-tint">{item.user}</span>
                    <span className="min-w-0 truncate text-label">{item.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ScrollArea className={cn("h-40", preset.scrollWrap)}>
              <ul className={cn("text-xs", isEditorial ? "divide-y divide-separator/70" : "divide-y divide-separator/50")}>
                {SAMPLE_DANMAKU.map((item) => (
                  <li key={item.time} className="flex items-baseline gap-2.5 px-3 py-2 hover:bg-fill/35">
                    <span className="shrink-0 tabular-nums text-label-tertiary">{item.time}</span>
                    <span className="shrink-0 font-medium text-tint">{item.user}</span>
                    <span className="min-w-0 truncate text-label">{item.text}</span>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}
        </section>

        {/* 4. 后台设置表单 */}
        <section className="space-y-2">
          <h4 className="text-xs font-medium text-label-tertiary">4. 设置表单示例</h4>
          <div className={cn("space-y-3", preset.formWrap)}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-label-secondary">歌单展示方式</span>
                {preset.usesNativeControls ? (
                  <select
                    value={displayMode}
                    onChange={(event) => setDisplayMode(event.target.value)}
                    className={cn("w-full cursor-pointer outline-none", preset.controlHeight, preset.selectTrigger)}
                  >
                    <option value="all">全量展示</option>
                    <option value="paginated">分页展示</option>
                  </select>
                ) : (
                  <Select value={displayMode} onValueChange={setDisplayMode}>
                    <SelectTrigger className={cn("w-full text-xs", preset.controlHeight, preset.selectTrigger)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      <SelectItem value="all">全量展示</SelectItem>
                      <SelectItem value="paginated">分页展示</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-label-secondary">每页条数</span>
                <input
                  type="number"
                  value={pageSize}
                  onChange={(event) => setPageSize(event.target.value)}
                  className={cn("w-full px-3 tabular-nums outline-none transition", preset.controlHeight, preset.input)}
                />
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs">
              <span className="text-label-secondary">页眉说明</span>
              <input
                type="text"
                value={remark}
                onChange={(event) => setRemark(event.target.value)}
                className={cn("w-full px-3 outline-none transition", preset.controlHeight, preset.input)}
              />
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1 text-xs">
              <button type="button" className={cn("inline-flex cursor-pointer items-center gap-1 transition", preset.controlHeight, preset.btnSecondary)}>
                <RotateCcw className="size-3.5" />
                重置
              </button>
              <button type="button" className={cn("inline-flex cursor-pointer items-center gap-1 transition", preset.controlHeight, preset.btnPrimary)}>
                <Save className="size-3.5" />
                保存设置
              </button>
            </div>
          </div>
        </section>
      </div>
    </article>
  )
}

export function StyleCompare() {
  const [layout, setLayout] = useState<"split" | "single">("split")
  const [leftId, setLeftId] = useState<StyleId>("current")
  const [rightId, setRightId] = useState<StyleId>("shadcn-linear")

  const leftPreset = PRESETS.find((item) => item.id === leftId) ?? PRESETS[0]
  const rightPreset = PRESETS.find((item) => item.id === rightId) ?? PRESETS[1]

  return (
    <div className="flex flex-col gap-6">
      {/* 顶部控制栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-card/80 px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((preset) => {
            const active = layout === "single" ? leftId === preset.id : rightId === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => (layout === "single" ? setLeftId(preset.id) : setRightId(preset.id))}
                className={cn(
                  "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition",
                  active
                    ? "bg-label text-background"
                    : "bg-fill/70 text-label-secondary hover:bg-fill hover:text-label",
                )}
              >
                {preset.name}
              </button>
            )
          })}
        </div>

        <div className="inline-flex items-center rounded-md border border-separator bg-fill/60 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setLayout("split")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] px-2.5 py-1 transition",
              layout === "split" ? "bg-background text-label shadow-xs" : "text-label-secondary hover:text-label",
            )}
          >
            <Columns2 className="size-3.5" />
            并排对比
          </button>
          <button
            type="button"
            onClick={() => setLayout("single")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] px-2.5 py-1 transition",
              layout === "single" ? "bg-background text-label shadow-xs" : "text-label-secondary hover:text-label",
            )}
          >
            <Maximize2 className="size-3.5" />
            全宽预览
          </button>
        </div>
      </div>

      {/* 预览画布 */}
      {layout === "split" ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <StyleSampleCard
            label="左侧对照"
            preset={leftPreset}
            availablePresets={PRESETS}
            onSelectPreset={setLeftId}
          />
          <StyleSampleCard
            label="右侧候选"
            preset={rightPreset}
            availablePresets={PRESETS}
            onSelectPreset={setRightId}
          />
        </div>
      ) : (
        <StyleSampleCard
          label="全宽预览"
          preset={leftPreset}
          availablePresets={PRESETS}
          onSelectPreset={setLeftId}
        />
      )}

      {/* 综合对比总表 */}
      <section className="overflow-hidden rounded-lg border border-separator bg-card/85">
        <div className="border-b border-separator px-4 py-3">
          <h2 className="text-sm font-semibold text-label">5 套方案综合对比</h2>
          <p className="mt-0.5 text-xs text-label-secondary">
            点击顶部右上角的深浅色切换按钮，可以同时对比亮色和暗色模式下的观感差异。
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-separator bg-fill/50 text-label-secondary">
              <tr>
                <th className="px-4 py-2.5">方案</th>
                <th className="px-4 py-2.5">圆角与气质</th>
                <th className="px-4 py-2.5">下拉框 / 滚动条</th>
                <th className="px-4 py-2.5">额外包体积</th>
                <th className="px-4 py-2.5">迁移成本</th>
                <th className="px-4 py-2.5">推荐度</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator/70">
              {PRESETS.map((preset) => (
                <tr key={preset.id} className="hover:bg-fill/35">
                  <td className="px-4 py-2.5 font-medium text-label">{preset.name}</td>
                  <td className="px-4 py-2.5 text-label-secondary">{preset.radiusLabel}</td>
                  <td className="px-4 py-2.5 text-label-secondary">
                    {preset.usesNativeControls ? "浏览器原生控件" : "自定义下拉框 + 细滚动条"}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-label-secondary">{preset.bundleCost}</td>
                  <td className="px-4 py-2.5 text-label-secondary">{preset.migrationCost}</td>
                  <td className="px-4 py-2.5 text-tint">{preset.recommendation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
