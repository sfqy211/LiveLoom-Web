import { useState } from "react"
import {
  ChromeButton,
  ChromeLink,
  DatePicker,
  MaterialCard,
  PageContainer,
  PageHeader,
  SearchField,
  SegmentedControl,
  Stat,
  StatGroup,
  StateView,
  StatusBadge,
  TopBar,
} from "@/components/glass"
import { StyleCompare } from "./style-compare"
import { cn } from "@/lib/utils"

type Category = "all" | "chat" | "gift" | "activity"

const CATEGORIES: ReadonlyArray<{ value: Category; label: string }> = [
  { value: "all", label: "全部" },
  { value: "chat", label: "弹幕" },
  { value: "gift", label: "礼物" },
  { value: "activity", label: "动态" },
]

function Section(props: { title: string; children: React.ReactNode }) {
  return (
    <MaterialCard aria-labelledby={`showcase-${props.title}`}>
      <h2 id={`showcase-${props.title}`} className="eyebrow mb-4">
        {props.title}
      </h2>
      <div className="flex flex-wrap items-center gap-3">{props.children}</div>
    </MaterialCard>
  )
}

/** 开发时对照用的组件总览。只在开发服务器里存在，不会进生产构建。 */
export default function Showcase() {
  const [tab, setTab] = useState<"compare" | "legacy">("compare")
  const [category, setCategory] = useState<Category>("all")
  const [query, setQuery] = useState("")
  const [day, setDay] = useState<string | undefined>()

  return (
    <>
      <TopBar
        controls={
          <>
            <SearchField
              value={query}
              onChange={setQuery}
              aria-label="搜索主播"
              className="w-full max-w-xs"
            />
            <DatePicker value={day} onChange={setDay} />
          </>
        }
      />
      <PageContainer>
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <PageHeader
            className="mb-0 sm:mb-0"
            title={tab === "compare" ? "组件库与样式对比" : "组件总览"}
            description={
              tab === "compare"
                ? "开发预览页：并排对比当前大圆角风格与其他主流组件库风格（表格、下拉框、滚动条、表单）。不会打进生产构建。"
                : "开发时对照用的组件清单，只在开发服务器里存在。"
            }
          />
          <SegmentedControl
            options={[
              { value: "compare", label: "样式与组件库对比" },
              { value: "legacy", label: "原有组件总览" },
            ]}
            value={tab}
            onChange={setTab}
            aria-label="预览页视图"
            size="sm"
          />
        </div>
        {tab === "compare" ? (
          <StyleCompare />
        ) : (
        <div className="flex flex-col gap-6">
          <Section title="按钮">
            <ChromeButton>默认</ChromeButton>
            <ChromeButton variant="glass">液态玻璃</ChromeButton>
            <ChromeButton variant="filled">有底</ChromeButton>
            <ChromeButton variant="primary">主操作</ChromeButton>
            <ChromeButton variant="bare">无底</ChromeButton>
            <ChromeButton variant="primary" disabled>
              禁用
            </ChromeButton>
            <ChromeButton size="sm" variant="filled">
              小
            </ChromeButton>
            <ChromeButton size="lg" variant="primary">
              大
            </ChromeButton>
            <ChromeLink href="/">站内链接</ChromeLink>
          </Section>
          <Section title="分段控件">
            <SegmentedControl
              options={CATEGORIES}
              value={category}
              onChange={setCategory}
              aria-label="事件分类"
            />
            <SegmentedControl
              options={CATEGORIES}
              value={category}
              onChange={setCategory}
              aria-label="小号事件分类"
              size="sm"
            />
          </Section>
          <Section title="状态徽标">
            <StatusBadge ended={false} />
            <StatusBadge ended />
          </Section>
          <MaterialCard>
            <h2 className="eyebrow mb-4">数据条</h2>
            <StatGroup>
              <Stat label="事件" value="793" />
              <Stat label="观看" value="61.7 万" />
              <Stat label="点赞" value="145.7 万" />
              <Stat label="时长" value="3 小时 14 分" />
              <dd className="col-span-full mt-1 text-caption tabular-nums text-label-tertiary sm:order-last sm:mt-0 sm:w-full sm:basis-full">
                弹幕 594 · 礼物 19 · 动态 180
              </dd>
            </StatGroup>
          </MaterialCard>
          <div className="grid gap-6 sm:grid-cols-3">
            <StateView state="loading" rows={4} />
            <StateView
              state="empty"
              title="尚无公开场次"
              description="换个日期，或者清除筛选条件再看看。"
              action={<ChromeButton size="sm">清除筛选</ChromeButton>}
            />
            <StateView
              state="error"
              title="归档暂时无法读取"
              description="服务没有响应，稍后重试一般就能恢复。"
              action={
                <ChromeButton size="sm" variant="primary">
                  重试
                </ChromeButton>
              }
            />
          </div>
          <MaterialCard>
            <h2 className="eyebrow mb-4">长内容</h2>
            <p className="mb-4 text-body text-label">
              这一段用来检查顶栏浮在内容上滚动时的效果。往下滚，文字会从半透明的顶栏后面经过。
            </p>
            <ol className="flex flex-col">
              {Array.from({ length: 40 }, (_, index) => (
                <li
                  key={index}
                  className={cn(
                    "flex items-center justify-between gap-4 border-t border-separator py-3 text-body",
                    index % 4 === 0 && "text-tint",
                    index % 4 === 1 && "font-semibold",
                    index % 4 === 2 && "text-label-secondary",
                  )}
                >
                  <span>第 {index + 1} 行：用于观察顶栏透明度的示例文字</span>
                  <span className="text-footnote tabular-nums text-label-tertiary">
                    20:{String(index).padStart(2, "0")}
                  </span>
                </li>
              ))}
            </ol>
          </MaterialCard>
        </div>
        )}
      </PageContainer>
    </>
  )
}
