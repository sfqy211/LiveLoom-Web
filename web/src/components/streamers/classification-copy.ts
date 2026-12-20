/** 没有社团信息的主播统一归为这一组（不属于任何已登记公会）。 */
export const UNSORTED_ORG_LABEL = "个人势/其他社团"

/** 读屏用的完整描述：把两个标签念成一句话，避免只听到两个词。 */
export function describeClassification(org: string | null, division: string | null): string {
  const orgLabel = org?.trim() || UNSORTED_ORG_LABEL
  const divisionLabel = division?.trim()
  if (!divisionLabel) return org ? `所属 ${orgLabel}` : orgLabel
  return org ? `所属 ${orgLabel}，分区 ${divisionLabel}` : `${orgLabel}，分区 ${divisionLabel}`
}
