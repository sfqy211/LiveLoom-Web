import { useCanGoBack, useRouter } from "@tanstack/react-router"
import { ChevronLeft } from "lucide-react"
import { ChromeLink } from "./glass-link"

export interface BackButtonProps {
  /** 可访问名称，默认「返回主播名录」。 */
  label?: string
  /** 没有站内历史时的去向，默认主播详情页。 */
  href?: string
  className?: string
}

/**
 * 返回上一级。从主播详情点进某一场的，就退回浏览器历史（保留筛选和滚动位置）；
 * 直接打开或分享进来的详情页没有上一页，这时去主播详情。
 * 放在顶栏里，所以平时不带底，和站名的形态一致。
 */
export function BackButton({ label = "返回主播详情", href = "/streamers", className }: BackButtonProps) {
  const router = useRouter()
  const canGoBack = useCanGoBack()

  return (
    <ChromeLink
      href={href}
      variant="bare"
      icon={<ChevronLeft />}
      className={className}
      aria-label={label}
      navigate={() => {
        if (canGoBack) router.history.back()
        else router.navigate({ href })
      }}
    >
      返回
    </ChromeLink>
  )
}
