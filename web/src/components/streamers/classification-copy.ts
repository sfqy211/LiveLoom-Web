/** 读屏用的完整描述：把两个标签念成一句话，避免只听到两个词。 */
export function describeClassification(org: string | null, division: string | null): string {
  if (!org && !division) return "未分类"
  if (!org) return `未分类，分区 ${division}`
  return division ? `所属 ${org}，分区 ${division}` : `所属 ${org}`
}
