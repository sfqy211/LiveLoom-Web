import { createFileRoute, redirect } from "@tanstack/react-router"

/** 旧的日程路径已并回主播场次页，保留重定向避免历史链接失效。 */
export const Route = createFileRoute("/streamers_/$uid_/schedule")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/streamers/$uid", params: { uid: params.uid }, replace: true })
  },
})
