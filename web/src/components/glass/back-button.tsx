import { useCanGoBack, useRouter } from "@tanstack/react-router"
import { ChevronLeft } from "lucide-react"
import { ChromeLink } from "./glass-link"

export interface BackButtonProps {
  /** 可访问名称，默认「返回归档」。 */
  label?: string
  /** 没有站内历史时的去向，默认首页。 */
  href?: string
  className?: string
}

/**
 * 返回归档。从目录点进来的（目录带着筛选条件和滚动位置）就退回浏览器历史，
 * 直接打开或分享进来的详情页没有上一页，这时去首页。
 * 放在顶栏里，所以平时不带底，和站名的形态一致。
 */
export function BackButton({ label = "返回归档", href = "/", className }: BackButtonProps) {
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
      归档
    </ChromeLink>
  )
}
