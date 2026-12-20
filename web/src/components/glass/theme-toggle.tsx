import { Moon, Sun } from "lucide-react"
import { toggleTheme, useTheme } from "@/lib/theme"
import { ChromeButton } from "./chrome-button"

/** 明暗切换。图标表示点了之后会变成的样子。 */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme()
  const toDark = theme !== "dark"

  return (
    <ChromeButton
      variant="glass"
      size="sm"
      icon={toDark ? <Moon /> : <Sun />}
      aria-label={toDark ? "切换到深色模式" : "切换到浅色模式"}
      title={toDark ? "切换到深色模式" : "切换到浅色模式"}
      onClick={toggleTheme}
      className={className}
    />
  )
}
