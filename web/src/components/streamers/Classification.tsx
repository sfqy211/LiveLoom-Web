import { cn } from "@/lib/utils"
import { UNSORTED_ORG_LABEL } from "./classification-copy"

/** 归属的展示形态。两个字段都可能为空。 */
export interface ClassificationProps {
  org: string | null
  division: string | null
  /** `xs` 比 caption 再小一档，只用在信息最密的卡片里。 */
  size?: "xs" | "sm"
  className?: string
}

/**
 * 「社团 / 分区」的短标签，用在名录行和详情页头部。
 *
 * 规则：
 * - 有社团：显示社团名，有分区时接一个「· 分区」；
 * - 没有社团：明确写「个人势/其他社团」，不空着——空着会让人以为数据没加载出来；
 *   这时如果仍有分区，把它一起写出来（没有社团也允许有分区）。
 */
export function Classification({ org, division, size = "sm", className }: ClassificationProps) {
  const unsorted = !org?.trim()
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-sm",
        size === "xs" ? "px-1 py-px text-[10px]" : "px-1.5 py-0.5 text-caption",
        unsorted ? "bg-fill text-label-tertiary" : "bg-tint/10 text-tint",
        className,
      )}
    >
      <span className="whitespace-nowrap">{org?.trim() || UNSORTED_ORG_LABEL}</span>
      {division ? (
        <>
          <span aria-hidden="true" className="text-label-tertiary">
            ·
          </span>
          <span className="whitespace-nowrap text-label-secondary">{division}</span>
        </>
      ) : null}
    </span>
  )
}
