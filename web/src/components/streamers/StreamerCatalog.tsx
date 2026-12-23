import type { StreamerSummary } from "@/lib/api"
import { cn } from "@/lib/utils"
import { ChevronRight } from "lucide-react"
import { useId, useMemo, useState } from "react"
import { StreamerTileGrid } from "./StreamerTile"
import { groupStreamers, orgLabel, type OrgGroup, type DivisionGroup } from "./groups"

/** 折叠按钮：一行标题，右侧箭头旋转 90° 表示展开。 */
function Disclosure({
  label,
  count,
  open,
  onToggle,
  level,
  controls,
}: {
  label: string
  count: number
  open: boolean
  onToggle: () => void
  level: 1 | 2
  controls: string
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        "group flex w-full items-center gap-2 rounded-xl text-left transition-colors hover:bg-row-hover",
        level === 1 ? "px-2 py-2" : "px-2 py-1.5",
      )}
    >
      <ChevronRight
        aria-hidden="true"
        className={cn(
          "shrink-0 text-label-tertiary transition-transform duration-150",
          open && "rotate-90",
          level === 1 ? "size-4" : "size-3.5",
        )}
      />
      <span
        className={cn(
          "min-w-0 truncate",
          level === 1 ? "text-subhead font-semibold text-label" : "text-footnote text-label-secondary",
        )}
      >
        {label}
      </span>
      <span className="ml-auto shrink-0 text-caption tabular-nums text-label-tertiary">{count}</span>
    </button>
  )
}

export interface StreamerCatalogProps {
  favorites: ReadonlySet<string>
  streamers: StreamerSummary[]
  /** 目录本身在取数时标记为忙碌（列表还是上一份）。 */
  busy?: boolean
}

/**
 * 按「社团 → 分区 → 主播」折叠展示完整名录。
 *
 * 默认状态：所有社团都展开、所有分区都展开——名录是给「逛逛有谁」用的，
 * 一进来就全折叠反而要多点好几次。折叠是为了收起不关心的部分、让长名单变短。
 *
 * 只有分区、没有直属主播的社团，会直接列分区；有直属主播的社团，
 * 先列直属主播，再列分区。
 */
export function StreamerCatalog({ streamers, favorites, busy = false }: StreamerCatalogProps) {
  const groups = useMemo(() => groupStreamers(streamers), [streamers])
  const baseId = useId()
  // 用「一组默认全开」的集合：记录被手动收起的那些，而不是展开的那些，
  // 这样新数据进来时（比如换了筛选）默认仍然是展开的。
  const [collapsedOrgs, setCollapsedOrgs] = useState<ReadonlySet<string>>(new Set())
  const [collapsedDivisions, setCollapsedDivisions] = useState<ReadonlySet<string>>(new Set())

  const orgKey = (group: OrgGroup) => group.name ?? "\u0000unclassified"
  const divisionKey = (org: OrgGroup, division: DivisionGroup) =>
    `${orgKey(org)}\u0000${division.name ?? ""}`

  const toggle = (set: ReadonlySet<string>, key: string, update: (next: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    update(next)
  }

  return (
    <div
      className="catalog-shell rounded-2xl"
      aria-busy={busy || undefined}
      style={{ contain: "paint" }}
    >
      <div className="flex flex-col gap-0.5 p-1.5">
        {groups.map((group) => {
          const orgOpen = !collapsedOrgs.has(orgKey(group))
          const orgPanelId = `${baseId}-org-${orgKey(group)}`
          const label = orgLabel(group.name)
          // 只有一种分区、且没有直属主播时，社团和分区是同一层信息，
          // 再折一层只会多一次点击，所以直接把分区标题省掉。
          const redundantDivision =
            group.direct.length === 0 && group.divisions.length === 1

          return (
            <section key={orgKey(group)} className="flex flex-col">
              <Disclosure
                label={label}
                count={group.total}
                open={orgOpen}
                onToggle={() =>
                  toggle(collapsedOrgs, orgKey(group), setCollapsedOrgs)
                }
                level={1}
                controls={orgPanelId}
              />

              {orgOpen ? (
                <div id={orgPanelId} className="flex flex-col gap-1.5 pb-1.5 pl-2 sm:pl-3">
                  {/* 社团里没填分区的主播直接排，不加「未分区」小标题：
                      多一层标题只会让树更深，而「这些人没有分区」本身不是重要信息 */}
                  {group.direct.length > 0 ? (
                    <StreamerTileGrid favorites={favorites} streamers={group.direct} />
                  ) : null}

                  {group.divisions.map((division) => {
                    if (redundantDivision) {
                      // 唯一分区且没有直属主播：分区名还是要写出来（它是有用的信息），
                      // 但不再做成可折叠的第二层，少一次点击。
                      return (
                        <div key={division.name} className="flex flex-col gap-1">
                          <p className="px-1.5 text-caption text-label-tertiary">
                            {division.name}
                          </p>
                          <StreamerTileGrid favorites={favorites} streamers={division.streamers} />
                        </div>
                      )
                    }
                    const divOpen = !collapsedDivisions.has(divisionKey(group, division))
                    const divPanelId = `${orgPanelId}-${division.name}`
                    return (
                      <div key={division.name} className="flex flex-col">
                        <Disclosure
                          label={division.name!}
                          count={division.streamers.length}
                          open={divOpen}
                          onToggle={() =>
                            toggle(collapsedDivisions, divisionKey(group, division), setCollapsedDivisions)
                          }
                          level={2}
                          controls={divPanelId}
                        />
                        {divOpen ? (
                          <div id={divPanelId} className="pb-0.5 pl-2 sm:pl-3">
                            <StreamerTileGrid favorites={favorites} streamers={division.streamers} />
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
}
