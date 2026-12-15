import { ChromeButton } from "@/components/glass"
import type { StreamerTaxonomy } from "@/lib/api"
import { cn } from "@/lib/utils"
import { Tags } from "lucide-react"

/** 名录的归属筛选。`unclassified` 与「某个社团」互斥。 */
export interface OrgFilterValue {
  org?: string
  division?: string
  scope?: "unclassified"
}

export interface OrgFilterProps {
  taxonomy: StreamerTaxonomy | undefined
  value: OrgFilterValue
  onChange: (next: OrgFilterValue) => void
  /** 分类汇总取不到时的重试。 */
  onRetry?: () => void
}

/**
 * 按「所属 / 分区」筛选名录。
 *
 * 两排：第一排是社团（含「未分类」和「全部」），第二排是选中社团下的分区。
 * 未分类是一个显式的筛选项，不是一个空状态——它是真实存在的一类主播。
 */
export function OrgFilter({ taxonomy, value, onChange, onRetry }: OrgFilterProps) {
  const selectedOrg = taxonomy?.orgs.find((entry) => entry.name === value.org)
  const unclassified = value.scope === "unclassified"

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1.5 pr-1 text-caption text-label-tertiary">
          <Tags className="size-3.5" aria-hidden="true" />
          所属
        </span>
        <FilterChip
          label="全部"
          active={!value.org && !unclassified}
          onClick={() => onChange({})}
        />
        {taxonomy?.orgs.map((entry) => (
          <FilterChip
            key={entry.name}
            label={`${entry.name} (${entry.streamers})`}
            active={value.org === entry.name}
            onClick={() => onChange({ org: entry.name })}
          />
        ))}
        {taxonomy && taxonomy.unclassified > 0 ? (
          <FilterChip
            label={`未分类 (${taxonomy.unclassified})`}
            active={unclassified}
            onClick={() => onChange({ scope: "unclassified" })}
          />
        ) : null}
        {!taxonomy && onRetry ? (
          <ChromeButton size="sm" onClick={onRetry}>
            分类没加载出来，重试
          </ChromeButton>
        ) : null}
      </div>

      {/* 第二排只在这个社团有分区时出现 */}
      {selectedOrg && selectedOrg.divisions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="pr-1 text-caption text-label-tertiary">分区</span>
          <FilterChip
            label="全部"
            active={!value.division}
            onClick={() => onChange({ org: selectedOrg.name })}
          />
          {selectedOrg.divisions.map((division) => (
            <FilterChip
              key={division}
              label={division}
              active={value.division === division}
              onClick={() => onChange({ org: selectedOrg.name, division })}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "min-h-8 rounded-full px-2.5 text-caption transition-colors",
        active
          ? "bg-tint/12 font-semibold text-tint"
          : "bg-fill/60 text-label-secondary hover:bg-row-hover hover:text-label",
      )}
    >
      {label}
    </button>
  )
}
