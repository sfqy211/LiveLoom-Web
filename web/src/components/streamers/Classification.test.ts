import { describeClassification, UNSORTED_ORG_LABEL } from "./classification-copy"
import { describe, expect, it } from "vitest"

/**
 * 归属的文案规则。组件本身是纯展示，规则集中在这里测：
 * 没有社团的主播归为「个人势/其他社团」，不能被写成空白。
 */
describe("describeClassification", () => {
  it("社团 + 分区：一句话说全", () => {
    expect(describeClassification("夜航社", "歌势")).toBe("所属 夜航社，分区 歌势")
  })

  it("只有社团", () => {
    expect(describeClassification("夜航社", null)).toBe("所属 夜航社")
  })

  it("个人势/其他社团但有分区：两个都要说出来", () => {
    expect(describeClassification(null, "杂谈")).toBe(`${UNSORTED_ORG_LABEL}，分区 杂谈`)
  })

  it("什么都没有就是个人势/其他社团", () => {
    expect(describeClassification(null, null)).toBe(UNSORTED_ORG_LABEL)
  })
})
