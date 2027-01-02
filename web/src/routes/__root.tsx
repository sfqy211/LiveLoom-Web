import { useCallback, useLayoutEffect, useRef } from "react"
import { createRootRoute, HeadContent, Outlet, useMatches, useNavigate } from "@tanstack/react-router"
import type { ErrorComponentProps } from "@tanstack/react-router"
import {
  BrandMark,
  ChromeButton,
  ChromeLink,
  NodeStatus,
  PageContainer,
  SiteNav,
  StateView,
  TopBar,
} from "@/components/glass"
import { StreamerSearch } from "@/components/overview/StreamerSearch"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Toaster } from "@/components/ui/sonner"
import { Wallpaper } from "@/components/wallpaper"
import { SITE_NAV } from "@/lib/nav"

const icpNumber = import.meta.env.VITE_ICP_NUMBER?.trim()

function SiteFooter() {
  return (
    <footer className="mx-auto grid w-full max-w-[1440px] grid-cols-[1fr_auto] items-center gap-x-3 px-4 pb-6 pt-6 text-footnote text-label-secondary sm:px-6 md:grid-cols-[1fr_auto_1fr]">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <BrandMark className="size-4" />
        <span>万象台</span>
        <span aria-hidden="true" className="hidden sm:inline">·</span>
        <span className="hidden sm:inline">B 站直播的公开文字归档</span>
      </p>
      {icpNumber && (
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer"
          className="col-span-2 row-start-2 justify-self-center hover:text-tint md:col-span-1 md:col-start-2 md:row-start-1">
          {icpNumber}
        </a>
      )}
      <div className="col-start-2 row-start-1 flex items-center gap-4 justify-self-end md:col-start-3">
        <NodeStatus className="whitespace-nowrap" />
        <Dialog>
          <DialogTrigger className="min-h-11 hover:text-tint">
            关于
          </DialogTrigger>
          <DialogContent className="rounded-xl">
            <DialogTitle className="flex items-center gap-2">
              <BrandMark className="size-5 text-tint" />
              关于万象台
            </DialogTitle>
            <DialogDescription className="text-subhead leading-relaxed text-label-secondary">
              万象台是 B 站直播的公开文字归档。你可以按主播和日期查找场次，沿着时间线回看弹幕、礼物和字幕。
            </DialogDescription>
            <p className="text-footnote leading-relaxed text-label-secondary">
              归档范围取决于录制时间。自动生成的字幕、演唱片段和 AI 总结可能有误，供回看时参考。
            </p>
            <a className="w-fit text-footnote text-tint hover:underline" href="https://github.com/sfqy211/LiveLoom-Web"
              target="_blank" rel="noopener noreferrer">查看项目源码</a>
          </DialogContent>
        </Dialog>
      </div>
    </footer>
  )
}

/** 公开页面共用同一套全局顶栏；管理台和开发展示页自带独立顶栏。 */
function SiteOutlet() {
  const routeId = useMatches({
    select: (matches) => matches.at(-1)?.routeId ?? null,
  })
  const slidePage = routeId === "/" || routeId === "/streamers" ? routeId : null
  const isStandaloneShell = routeId === "/admin" || routeId === "/showcase"
  const previous = useRef(slidePage)
  const content = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const from = previous.current
    previous.current = slidePage
    if (content.current && from && from !== slidePage) {
      content.current.dataset.enterFrom = from === "/" ? "right" : "left"
    }
  }, [slidePage])

  const navigate = useNavigate()
  const onOpenStreamer = useCallback(
    (uid: string) => {
      void navigate({
        to: "/streamers/$uid",
        params: { uid },
        search: { range: "30" },
      })
    },
    [navigate],
  )

  if (isStandaloneShell) return <Outlet />

  return (
    <>
      <TopBar
        nav={<SiteNav items={SITE_NAV} />}
        controls={<StreamerSearch size="sm" onOpenStreamer={onOpenStreamer} />}
        status
      />
      {slidePage ? (
        <div key={slidePage} ref={content} className="site-page">
          <Outlet />
        </div>
      ) : (
        <Outlet />
      )}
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
    <PageContainer>
      <StateView
        state="empty"
        headingLevel={1}
        title="找不到这个页面"
        description="链接可能写错了，或者这一页已经不在了。"
        action={<ChromeLink href="/">回到首页</ChromeLink>}
      />
    </PageContainer>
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
