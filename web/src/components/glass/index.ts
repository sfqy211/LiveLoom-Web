/**
 * 应用层的组件入口。页面只从这里引入控件，不直接碰 Radix 和 shadcn。
 *
 * 三层（见 .impeccable.md）：
 * - 控制层（玻璃）：TopBar、SegmentedControl、SearchField、DatePicker、ChromeButton、ChromeLink、ThemeToggle。
 *   浮在滚动内容之上，半透明填充 + 背景模糊，一屏之内数量要少。
 * - 内容层（磨砂材质）：MaterialCard、StatGroup、StateView、StatusBadge。承载正文和数据。
 * - 壁纸：由外壳提供，页面不直接管。
 *
 * 页面的固定写法：
 *   <TopBar leading={…} controls={…} />
 *   <PageContainer>
 *     <PageHeader title="…" />
 *     …
 *   </PageContainer>
 *
 * 这一层由外壳维护；页面缺什么就在页面内用 token 写局部实现，不要改这里的文件。
 */
export { GlassLayer } from "./glass-layer"
export { TopBar } from "./top-bar"
export { BackButton } from "./back-button"
export { SiteNav, type SiteNavItem } from "./site-nav"
export { BrandMark } from "./brand"
export { NodeStatus } from "./node-status"
export { ChromeButton } from "./chrome-button"
export { ChromeLink } from "./glass-link"
export { SegmentedControl } from "./segmented-control"
export { SearchField } from "./search-field"
export { ChromeSelect, type ChromeSelectProps, type SelectOption } from "./select"
export { DatePicker } from "./date-picker"
export { PageContainer, PageHeader, MaterialCard } from "./page"
export { Stat, StatGroup } from "./stat-group"
export { StatusBadge } from "./status-badge"
export { StateView } from "./state-view"
