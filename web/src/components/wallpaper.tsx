/**
 * 背景：纯色底 + 点阵网格。在样式里画（见 index.css 第 6 节），
 * 组件本身只是个挂载点，不需要滚监听——点阵是平的，没有视差。
 */
export function Wallpaper() {
  return <div className="wallpaper" aria-hidden="true" />
}
