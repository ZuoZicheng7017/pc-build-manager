import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'
import { errorMessage } from './api'

export function useApi<T>(loader: () => Promise<T>, deps: DependencyList = []) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const loaderRef = useRef(loader)
  const loadedRef = useRef(false)
  loaderRef.current = loader

  useEffect(() => {
    let alive = true
    // 首次加载显示 loading，后续筛选/刷新只标记 refreshing，避免整页闪烁
    if (loadedRef.current) setRefreshing(true)
    else setLoading(true)
    setError(null)
    loaderRef.current()
      .then((result) => {
        if (!alive) return
        loadedRef.current = true
        setData(result)
      })
      .catch((err) => { if (alive) setError(errorMessage(err)) })
      .finally(() => { if (alive) { setLoading(false); setRefreshing(false) } })
    return () => { alive = false }
  }, [...deps, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])

  // 离线写操作同步或多端数据变更后，刷新当前页面数据
  useEffect(() => {
    const onSync = () => reload()
    window.addEventListener('offline-sync', onSync)
    window.addEventListener('api-reload', onSync)
    return () => {
      window.removeEventListener('offline-sync', onSync)
      window.removeEventListener('api-reload', onSync)
    }
  }, [reload])

  return { data, loading, refreshing, error, reload, setData }
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function useDocTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · 装机管家` : '装机管家 · 上门装机管理'
  }, [title])
}
