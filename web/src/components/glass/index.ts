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
export { TopBar, type TopBarProps } from "./top-bar"
export { BackButton, type BackButtonProps } from "./back-button"
export { NodeStatus } from "./node-status"
export { ThemeToggle } from "./theme-toggle"
export { SiteNav, type SiteNavProps, type SiteNavItem } from "./site-nav"
export { BrandMark } from "./brand"
export {
  ChromeButton,
  type ChromeButtonProps,
  type ChromeButtonVariant,
  type ChromeSize,
} from "./chrome-button"
export { ChromeLink, type ChromeLinkProps } from "./glass-link"
export {
  SegmentedControl,
  type SegmentedControlProps,
  type SegmentedOption,
} from "./segmented-control"
export { SearchField, type SearchFieldProps } from "./search-field"
export { DatePicker, type DatePickerProps } from "./date-picker"
export {
  PageContainer,
  type PageContainerProps,
  PageHeader,
  type PageHeaderProps,
} from "./page"
export { MaterialCard, type MaterialCardProps } from "./page"
export {
  Stat,
  StatGroup,
  type StatGroupProps,
  type StatProps,
} from "./stat-group"
export { StatusBadge, type StatusBadgeProps } from "./status-badge"
export {
  StateView,
  type StateViewProps,
  type ViewState,
} from "./state-view"
