import { cn } from "@/lib/utils"
import { UserRound } from "lucide-react"
import { useState } from "react"

export interface StreamerAvatarProps {
  /** 头像地址。为空时直接用占位图标。 */
  src: string | null
  /** 尺寸：搜索候选的列表用小一号，详情页头部用大一号。 */
  size?: "sm" | "md"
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
  const box = size === "md" ? "size-14 rounded-lg" : "size-9 rounded-xl"
  const icon = size === "md" ? "size-7" : "size-4"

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
