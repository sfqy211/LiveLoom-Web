import type { SiteNavItem } from "@/components/glass"

/**
 * 站内主导航，只有两格：首页和主播名录。
 * 场次不单列：每场直播都属于某位主播，从主播详情里进去看。
 */
export const SITE_NAV: readonly SiteNavItem[] = [
  { href: "/", label: "首页" },
  { href: "/streamers", label: "主播" },
]
