import { Component, type ErrorInfo, type ReactNode } from "react"

interface ChartBoundaryProps {
  fallback: ReactNode
  children: ReactNode
}

interface ChartBoundaryState {
  failed: boolean
}

/**
 * 在线人数图表的错误边界。
 *
 * 图表是延迟加载的独立代码块，加载可能失败（弱网、发版之后旧的代码块文件被删掉）。
 * 没有边界的话，这种失败会把访客带进整页的错误页——而其实只是少了一张图，
 * 下面的文字等价信息仍然可用。
 */
export class ChartBoundary extends Component<ChartBoundaryProps, ChartBoundaryState> {
  state: ChartBoundaryState = { failed: false }

  static getDerivedStateFromError(): ChartBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 上报给控制台：这类失败在页面上看不出来，只能从这里发现
    console.error("在线人数图表没能渲染", error, info.componentStack)
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
