import type { CSSProperties } from "react"
import { useTheme } from "@/lib/theme"
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Toaster as Sonner, type ToasterProps } from "sonner"

/** 提示条浮在内容之上，沿用玻璃材质并跟随明暗主题。 */
function Toaster(props: ToasterProps) {
  const theme = useTheme()

  return (
    <Sonner
      theme={theme}
      className="toaster"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--card)",
          "--normal-text": "var(--label)",
          "--normal-border": "var(--border)",
          "--border-radius": "1rem",
        } as CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
