import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"

// jsdom 不实现这些浏览器 API，而组件里用到了；只补够测试用的最小行为。
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false
    },
  })) as typeof window.matchMedia
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

if (!globalThis.IntersectionObserver) {
  globalThis.IntersectionObserver = class {
    readonly root = null
    readonly rootMargin = ""
    readonly thresholds: readonly number[] = []
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  } as unknown as typeof IntersectionObserver
}

// 玻璃组件库用 canvas 烘焙折射贴图（只用到 createImageData 和 putImageData）。
// jsdom 没有画布，getContext 返回 null，这里补一个刚好不抛错的最小实现。
HTMLCanvasElement.prototype.getContext = (() => ({
  createImageData(width: number, height: number) {
    return { data: new Uint8ClampedArray(width * height * 4), width, height }
  },
  putImageData() {},
})) as unknown as HTMLCanvasElement["getContext"]

// Radix Select 在 jsdom 下依赖指针捕获与 scrollIntoView。
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false
}
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = () => {}
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => {}
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

afterEach(() => {
  localStorage.removeItem("liveloom:recent-streamers")
  cleanup()
})
