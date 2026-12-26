import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Home, RotateCcw } from 'lucide-react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/** 整页渲染兜底：避免异常数据或某个页面报错时白屏，业务数据仍安全保存在本机 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[页面渲染异常]', error, info.componentStack)
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-8">
        <div className="w-full max-w-md rounded-xl border border-line bg-white p-6 shadow-[var(--shadow)] sm:p-8">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#fff3e8] text-[#f0883e]">
            <AlertTriangle size={20} />
          </div>
          <h1 className="mt-4 text-[18px] font-semibold text-ink">页面出了点问题</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">
            当前页面渲染失败，但数据仍完整保存在本机数据库中。你可以重新加载页面或返回工作台继续操作。
          </p>
          <details className="mt-4 rounded-lg border border-line bg-surface px-3 py-2 text-[11.5px] text-ink-3">
            <summary className="cursor-pointer select-none">查看错误详情</summary>
            <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[11px] text-ink-2">{error.message}</pre>
          </details>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-brand-700"
            >
              <RotateCcw size={14} /> 重新加载
            </button>
            <a
              href="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-surface"
            >
              <Home size={14} /> 返回工作台
            </a>
          </div>
        </div>
      </div>
    )
  }
}
