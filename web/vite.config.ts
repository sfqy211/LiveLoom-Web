import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import path from "node:path"
import { defineConfig } from "vitest/config"

// Vite 8 的原生配置加载器不支持 __dirname，统一用 import.meta.dirname。
const testing = Boolean(process.env.VITEST)

export default defineConfig({
  // 路由插件会生成 src/routeTree.gen.ts；测试直接读已生成的文件，不再跑插件。
  plugins: [...(testing ? [] : [tanstackRouter()]), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // 本地开发与预览时，/api 同源代理到本机的归档服务。
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8080",
    },
  },
  preview: {
    proxy: {
      "/api": "http://127.0.0.1:8080",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    restoreMocks: true,
  },
})
