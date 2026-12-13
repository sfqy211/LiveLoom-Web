import { useEffect, useRef } from "react"

/**
 * 固定在视口背后的彩色光晕。玻璃控件浮在它和滚动内容之上，折到的就是这一层。
 * 壁纸自己不动画；只把滚动位置写进 --scroll，由样式做很轻的视差。
 */
export function Wallpaper() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    // 位移类动效一律尊重「减弱动态效果」：这时壁纸完全静止。
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    let frame = 0
    const sync = () => {
      frame = 0
      node.style.setProperty("--scroll", String(window.scrollY))
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(sync)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    sync()

    return () => {
      window.removeEventListener("scroll", onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  return <div ref={ref} className="wallpaper" aria-hidden="true" />
}
