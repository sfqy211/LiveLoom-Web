import { BackButton, ChromeLink, PageContainer, StateView, TopBar } from "@/components/glass"

/**
 * 找不到场次时的一整页：链接里的 ID 不是合法的场次 ID，或者服务端回了 404 / 410（已撤回）。
 * 重试没有意义，所以只给一个回目录的出口。这是页面上唯一的内容，标题用 h1。
 */
export function SessionNotFound() {
  return (
    <>
      <TopBar leading={<BackButton />} />
      <PageContainer>
        <StateView
          state="empty"
          headingLevel={1}
          title="找不到这场直播"
          description="链接可能有误，或者这场直播不存在、已被撤回。可以从归档目录重新找一场。"
          action={<ChromeLink href="/">浏览归档目录</ChromeLink>}
        />
      </PageContainer>
    </>
  )
}
