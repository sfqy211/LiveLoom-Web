import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createRouter } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { routeTree } from "./routeTree.gen"
import { parseSearch, stringifySearch } from "./lib/search-params"
import "./index.css"

/** 旧版用 hash 路由（/#/sessions/<id>）。改成路径路由后把已经分享出去的旧链接接住。 */
function redirectLegacyHashLink(): void {
  const match = /^#\/sessions\/([0-9a-f-]{36})$/i.exec(window.location.hash)
  if (match) {
    window.history.replaceState(null, "", `/sessions/${match[1].toLowerCase()}`)
  }
}

redirectLegacyHashLink()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  scrollRestoration: true,
  // 默认的 JSON 序列化会把数字样子的字符串写成 ?q="5050"，见 lib/search-params.ts
  parseSearch,
  stringifySearch,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
