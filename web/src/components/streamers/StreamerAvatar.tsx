import { cn } from "@/lib/utils"
import { UserRound } from "lucide-react"
import { useState } from "react"

export interface StreamerAvatarProps {
  /** 头像地址。为空时直接用占位图标。 */
  src: string | null
  /** 尺寸：搜索候选用 sm，详情页头部用 md，名录卡片用 lg。 */
  size?: "sm" | "md" | "lg"
  className?: string
}

/**
 * 主播头像。
 *
 * 归档里的头像是外链（B 站 CDN 或云端 CDN），可能缺失、也可能加载失败，
 * 两种情况都退回到中性的占位图标，不留破图。B 站 CDN 有防盗链，必须带
 * `referrerPolicy="no-referrer"`。
 */
export function StreamerAvatar({ src, size = "sm", className }: StreamerAvatarProps) {
  const [failed, setFailed] = useState(false)
  const box =
    size === "lg" ? "size-14 rounded-xl" : size === "md" ? "size-14 rounded-full sm:size-16" : "size-9 rounded-full"
  const icon = size === "lg" ? "size-7" : size === "md" ? "size-7" : "size-4"

  if (!src || failed) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "grid shrink-0 place-items-center bg-fill text-label-secondary",
          box,
          className,
        )}
      >
        <UserRound className={icon} aria-hidden="true" />
      </span>
    )
  }

  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn("shrink-0 object-cover", box, className)}
    />
  )
}
