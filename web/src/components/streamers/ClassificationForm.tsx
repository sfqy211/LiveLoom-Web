import { ChromeButton } from "@/components/glass"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useSetStreamerProfile, type StreamerSummary, type StreamerTaxonomy } from "@/lib/api"
import { useId, useMemo, useState, type ReactElement } from "react"
import { streamerName } from "./presenters"

/** 归属编辑的表单本体。由 [`ClassificationDialog`] 用 key 挂载，每次打开都是干净状态。 */
export function ClassificationForm({
  streamer,
  taxonomy,
  onClose,
}: {
  streamer: StreamerSummary
  taxonomy: StreamerTaxonomy | undefined
  onClose: () => void
}): ReactElement {
  const titleId = useId()
  const orgListId = useId()
  const divisionListId = useId()
  const [org, setOrg] = useState(streamer.org ?? "")
  const [division, setDivision] = useState(streamer.division ?? "")
  const mutation = useSetStreamerProfile()

  // 选中已有社团时，提示它下面用过的分区
  const suggestedDivisions = useMemo(() => {
    const match = taxonomy?.orgs.find((entry) => entry.name === org.trim())
    return match?.divisions ?? []
  }, [taxonomy, org])

  const save = () => {
    mutation.mutate(
      {
        uid: streamer.streamer_uid,
        org: org.trim() || null,
        division: division.trim() || null,
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent aria-labelledby={titleId} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle id={titleId}>所属与分区</DialogTitle>
          <DialogDescription>
            编辑「{streamerName(streamer)}」的归属。社团留空就归到「个人势/其他社团」，这时仍然可以填分区。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-footnote text-label-secondary">所属社团</span>
            <Input
              value={org}
              onChange={(event) => setOrg(event.target.value)}
              placeholder="留空 = 个人势/其他社团"
              list={orgListId}
              maxLength={60}
              autoComplete="off"
            />
            <datalist id={orgListId}>
              {taxonomy?.orgs.map((entry) => (
                <option key={entry.name} value={entry.name} />
              ))}
            </datalist>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-footnote text-label-secondary">
              分区
              {org.trim() ? <span className="text-label-tertiary">（社团下的分区）</span> : (
                <span className="text-label-tertiary">（个人势/其他社团也可以有分区）</span>
              )}
            </span>
            <Input
              value={division}
              onChange={(event) => setDivision(event.target.value)}
              placeholder="例如：歌势 / 杂谈 / 电竞"
              list={divisionListId}
              maxLength={60}
              autoComplete="off"
            />
            <datalist id={divisionListId}>
              {suggestedDivisions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>

          {suggestedDivisions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-label-tertiary">用过的分区</span>
              {suggestedDivisions.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setDivision(name)}
                  className="min-h-7 rounded-sm bg-fill px-2 text-caption text-label-secondary transition-colors hover:bg-row-hover hover:text-label"
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}

          {mutation.isError ? (
            <p role="alert" className="text-footnote text-danger">
              {mutation.error.kind === "missing"
                ? "归档里找不到这位主播，可能刚被撤回。"
                : mutation.error.kind === "invalid"
                  ? "社团或分区名太长，或者含有不可见字符。"
                  : `没能保存（${mutation.error.message}）。`}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <ChromeButton onClick={onClose} disabled={mutation.isPending}>
            取消
          </ChromeButton>
          <ChromeButton
            variant="primary"
            onClick={save}
            disabled={mutation.isPending}
          >
            {mutation.isPending ? "保存中…" : "保存"}
          </ChromeButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
