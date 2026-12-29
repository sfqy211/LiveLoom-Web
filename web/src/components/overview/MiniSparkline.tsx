import { useId } from "react"
import { cn } from "@/lib/utils"

export interface MiniSparklineProps {
  /** 数值序列，至少 2 个点才会绘制曲线。 */
  values: readonly number[]
  width?: number
  height?: number
  className?: string
  /** 是否渲染底部柔光填充，默认开启。 */
  area?: boolean
}

/**
 * 极简绯红内联 SVG 走势线：用于 Hero 归档统计和「今日活跃主播」行尾。
 * 使用 React `useId()` 隔离渐变 ID，同一屏渲染多条也不会互相覆盖。
 */
export function MiniSparkline({
  values,
  width = 64,
  height = 20,
  className,
  area = true,
}: MiniSparklineProps) {
  const gradientId = useId()

  if (values.length < 2) return null

  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min
  if (max <= 0) return null

  const padX = 1.5
  const padY = 2.5
  const innerW = Math.max(1, width - padX * 2)
  const innerH = Math.max(1, height - padY * 2)

  const points = values.map((value, index) => {
    const x = padX + (index / (values.length - 1)) * innerW
    const ratio = span === 0 ? 0.5 : (value - min) / span
    const y = padY + (1 - ratio) * innerH
    return { x, y }
  })

  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ")

  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${height} L${points[0].x.toFixed(1)},${height} Z`

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0 overflow-visible", className)}
    >
      {area ? (
        <>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--tint-fill)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--tint-fill)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${gradientId})`} />
        </>
      ) : null}
      <path
        d={linePath}
        stroke="var(--tint)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
