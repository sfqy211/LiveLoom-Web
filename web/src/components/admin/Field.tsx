import type { ReactNode } from "react"

/** 表单里的一格：标签包住输入框；提示和错误放在标签外面，输入框的可访问名称只有标签文字。 */
export function Field({ label, error, hint, children }: {
  label: string
  error?: ReactNode
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="grid min-w-0 gap-1">
      <label className="grid min-w-0 gap-1">
        <span className="text-footnote text-label-secondary">{label}</span>
        {children}
      </label>
      {error ? (
        <p role="alert" className="text-footnote text-danger">{error}</p>
      ) : hint ? (
        <p className="text-caption text-label-tertiary">{hint}</p>
      ) : null}
    </div>
  )
}

/** 管理表单里的多行文本框，和 Input 同一套描边。 */
export const TEXTAREA_CLASS =
  "w-full resize-y rounded-lg border border-input bg-transparent p-2.5 leading-relaxed focus-visible:outline-ring disabled:opacity-50"

/** 管理表单里的原生下拉框。 */
export const SELECT_CLASS = "chrome-select h-10 min-w-40 px-3 text-subhead"
