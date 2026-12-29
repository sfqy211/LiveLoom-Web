import { cn } from "@/lib/utils"

/**
 * 控制层轻量磨砂背板。去掉厚重折射与畸变滤镜，只保留克制的半透明模糊层次。
 */
export function GlassLayer({ frosted = false }: { frosted?: boolean }) {
  return (
    <span
      className={cn("glass-layer glass-fallback", frosted && "glass-fallback--frosted")}
      aria-hidden="true"
    />
  )
}
