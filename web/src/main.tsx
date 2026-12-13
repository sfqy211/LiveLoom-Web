import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createRouter } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { routeTree } from "./routeTree.gen"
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
