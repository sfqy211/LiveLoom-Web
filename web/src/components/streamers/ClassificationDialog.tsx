import type { StreamerSummary, StreamerTaxonomy } from "@/lib/api"
import type { ReactElement } from "react"
import { ClassificationForm } from "./ClassificationForm"

export interface ClassificationDialogProps {
  /** 要编辑的主播；null 表示对话框关闭。 */
  streamer: StreamerSummary | null
  /** 已有的社团与分区，用来做快捷选择。 */
  taxonomy: StreamerTaxonomy | undefined
  onClose: () => void
}

/**
 * 编辑一位主播的「所属 / 分区」。
 *
 * 两个输入都是自由文本 + 已有值快捷选择：
 * - 社团留空 = 归到「个人势/其他社团」，这时分区仍然可以填；
 * - 已有的社团和分区做成按钮，避免同一个名字因为错字分裂成两类。
 *
 * 保存是整体替换：两个字段都清空就是回到「个人势/其他社团」，后端会清掉记录。
 */
export function ClassificationDialog({
  streamer,
  taxonomy,
  onClose,
}: ClassificationDialogProps): ReactElement | null {
  // 用 key 让每次打开都是一个新实例：输入直接用初始值，不需要在 effect 里 setState
  // （也顺手把上一次的错误状态清掉）
  if (!streamer) return null
  return (
    <ClassificationForm
      key={streamer.streamer_uid}
      streamer={streamer}
      taxonomy={taxonomy}
      onClose={onClose}
    />
  )
}
