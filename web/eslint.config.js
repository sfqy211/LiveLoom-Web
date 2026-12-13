import js from "@eslint/js"
import { defineConfig, globalIgnores } from "eslint/config"
import hooks from "eslint-plugin-react-hooks"
import refresh from "eslint-plugin-react-refresh"
import globals from "globals"
import tseslint from "typescript-eslint"

export default defineConfig([
  // routeTree.gen.ts 由路由插件生成，不该被 lint 或格式化。
  globalIgnores(["dist", "src/routeTree.gen.ts"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      hooks.configs.flat.recommended,
      refresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
  },
  // shadcn 生成的组件会同时导出 variants，TanStack 路由文件同时导出 Route 与页面组件。
  // 这是两套约定本身的要求，不是写法问题，按目录豁免。
  {
    files: ["src/components/ui/**", "src/routes/**"],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },
  // 该规则只在启用 React Compiler 时有意义；本项目不启用。
  {
    rules: {
      "react-hooks/incompatible-library": "off",
    },
  },
])
