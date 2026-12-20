import { LiquidGlass, useBrowserDetection } from "@creativoma/liquid-glass"

/**
 * 只折射控件背后的像素。交互、焦点、Radix 锚点和 Motion 布局都留给宿主。
 * 仅用于尺寸有限的控件；长列表和图表使用静态 material。
 */
export function GlassLayer({ frosted = false }: { frosted?: boolean }) {
  const { supportsRefraction, prefersReducedTransparency } = useBrowserDetection()
  if (!supportsRefraction || prefersReducedTransparency || typeof ResizeObserver === "undefined") {
    return <span className="glass-layer glass-fallback" aria-hidden="true" />
  }

  return (
    <LiquidGlass
      as="span"
      aria-hidden="true"
      className="glass-layer"
      style={{ position: "absolute", boxShadow: "none" }}
      refraction={0.8}
      backdropBlur={frosted ? 10 : 1}
      displacementScale={0}
      tintColor="var(--glass-tint)"
    />
  )
}
