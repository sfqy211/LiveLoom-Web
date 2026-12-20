import { useLayoutEffect, useRef } from "react"
import { createRootRoute, HeadContent, Outlet, useMatches } from "@tanstack/react-router"
import type { ErrorComponentProps } from "@tanstack/react-router"
import {
  BrandMark,
  ChromeButton,
  ChromeLink,
  PageContainer,
  SiteNav,
  StateView,
  TopBar,
} from "@/components/glass"
import { Toaster } from "@/components/ui/sonner"
import { Wallpaper } from "@/components/wallpaper"
import { SITE_NAV } from "@/lib/nav"

function SiteFooter() {
  return (
    <footer className="mx-auto w-full max-w-[1600px] px-3 pb-8 pt-4 sm:px-5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-footnote text-label-tertiary">
        <BrandMark className="size-4" />
        <span>万象台</span>
        <span aria-hidden="true">·</span>
        <span>B 站直播的公开文字归档</span>
      </p>
    </footer>
  )
}

/** 首页与名录共用顶栏，切换时保留导航滑块、焦点和节点状态。 */
function SiteOutlet() {
  const page = useMatches({
    select: (matches) => {
      const id = matches.at(-1)?.routeId
      return id === "/" || id === "/streamers" ? id : null
    },
  })
  const previous = useRef(page)
  const content = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const from = previous.current
    previous.current = page
    if (content.current && from && from !== page) {
      content.current.dataset.enterFrom = from === "/" ? "right" : "left"
    }
  }, [page])

  if (!page) return <Outlet />

  return (
    <>
      <TopBar nav={<SiteNav items={SITE_NAV} />} status />
      <div key={page} ref={content} className="site-page">
        <Outlet />
      </div>
    </>
  )
}

function AppShell() {
  return (
    <>
      {/* 路由的 head（各页的标题）要经由它才写进文档；React 会把 title 和 meta 提升到 <head> */}
      <HeadContent />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-material-raised focus:px-4 focus:py-3 focus:text-subhead focus:font-medium focus:text-tint"
      >
        跳到主要内容
      </a>
      <Wallpaper />
      <div className="relative flex min-h-svh flex-col">
        {/* 跳转链接和路由的滚动恢复会把焦点移到这里；焦点环只留给键盘用户 */}
        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          <SiteOutlet />
        </main>
        <SiteFooter />
      </div>
      <Toaster position="bottom-center" />
    </>
  )
}

function NotFoundView() {
  return (
    <>
      <TopBar nav={<SiteNav items={SITE_NAV} />} />
      <PageContainer>
        <StateView
          state="empty"
          headingLevel={1}
          title="找不到这个页面"
          description="链接可能写错了，或者这一页已经不在了。"
          action={<ChromeLink href="/">回到首页</ChromeLink>}
        />
      </PageContainer>
    </>
  )
}

function RouteError({ reset }: ErrorComponentProps) {
  return (
    <>
      <TopBar />
      <PageContainer>
        <StateView
          state="error"
          headingLevel={1}
          title="页面出了点问题"
          description="重试一次通常就能恢复。如果反复出现，可能是这个链接对应的数据有问题。"
          action={<ChromeButton onClick={() => reset()}>重试</ChromeButton>}
        />
      </PageContainer>
    </>
  )
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { title: "直播归档 · 万象台" },
      {
        name: "description",
        content:
          "万象台：B 站直播的公开文字归档，按主播和开播日期回看弹幕、礼物与在线人数。",
      },
    ],
  }),
  component: AppShell,
  notFoundComponent: NotFoundView,
  errorComponent: RouteError,
})
