import { useEffect, useRef, useState } from 'react'
import { ExternalLink, LocateFixed, MapPin, Navigation, Settings as SettingsIcon } from 'lucide-react'
import type { Settings } from '../../shared/types'
import { api } from '../lib/api'
import { useApi } from '../lib/hooks'
import { MAP_PROVIDERS, mapKeyOf, mapProviderOf, mapRouteUrl, mapSearchUrl } from '../lib/map'
import { createMapPicker, geocodeAddress, type MapPickerInstance, type MapPoint } from '../lib/mapSdk'
import { Button, Field, Input, Modal } from './ui'

const DEFAULT_CENTER: MapPoint = { lat: 31.2304, lng: 121.4737 }

export function MapPicker({
  open,
  onClose,
  address,
  onConfirm,
}: {
  open: boolean
  onClose: () => void
  address: string
  onConfirm: (address: string, lat?: number, lng?: number) => void
}) {
  const { data: settings } = useApi<Settings>(() => api.settings.get(), [])
  const provider = mapProviderOf(settings)
  const key = mapKeyOf(settings)
  const providerLabel = MAP_PROVIDERS.find((p) => p.key === provider)?.label ?? '腾讯地图'
  const [text, setText] = useState(address)
  const [point, setPoint] = useState<MapPoint | null>(null)
  const [loading, setLoading] = useState(false)
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState('')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapPickerInstance | null>(null)

  useEffect(() => {
    if (!open) return
    setText(address)
    setPoint(null)
    setError('')
    setLoading(Boolean(key))
  }, [open, address, key])

  useEffect(() => {
    if (!open || !key || !containerRef.current) return
    let cancelled = false
    setLoading(true)
    setError('')
    createMapPicker({
      provider,
      key,
      container: containerRef.current,
      initial: DEFAULT_CENTER,
      onPick: (p) => {
        if (cancelled) return
        setPoint(p)
        if (p.address) setText(p.address)
      },
    }).then((instance) => {
      if (cancelled) { instance.destroy(); return }
      mapRef.current = instance
      setLoading(false)
    }).catch((err) => {
      if (cancelled) return
      setError(err instanceof Error ? err.message : '地图初始化失败')
      setLoading(false)
    })
    return () => {
      cancelled = true
      mapRef.current?.destroy()
      mapRef.current = null
    }
  }, [open, provider, key])

  const locate = async () => {
    if (!text.trim() || !key) return
    setLocating(true)
    try {
      const found = await geocodeAddress(provider, key, text.trim())
      if (found) {
        setPoint(found)
        mapRef.current?.setCenter(found)
      } else {
        setError('未找到该地址，可直接点击地图选点或手动修改地址文字')
      }
    } finally {
      setLocating(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="地图选点与路线规划"
      description={`当前服务商：${providerLabel}（仅使用合规国内地图服务，Key 由本机设置填写）`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button onClick={() => { onConfirm(text.trim(), point?.lat, point?.lng); onClose() }} disabled={!text.trim()}>
            <MapPin size={14} /> 使用此地址
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-end gap-2">
          <Field label="上门地址" className="flex-1">
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="小区 / 楼栋 / 单元 / 门牌号" />
          </Field>
          {key && (
            <Button variant="secondary" onClick={() => void locate()} loading={locating} className="mb-0">
              <LocateFixed size={14} /> 定位
            </Button>
          )}
        </div>

        {key ? (
          <>
            {error && <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">{error}</p>}
            <div className="relative h-[320px] overflow-hidden rounded-lg border border-line bg-surface sm:h-[380px]">
              <div ref={containerRef} className="h-full w-full" />
              {loading && <div className="absolute inset-0 flex items-center justify-center bg-surface/80 text-xs text-ink-3">正在加载 {providerLabel}…</div>}
              {!loading && !error && (
                <p className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-white/90 px-2 py-1 text-[10.5px] text-ink-2 shadow-sm">
                  点击地图选点{point ? ` · ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : ''}
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="rounded-lg border border-line bg-surface p-4 text-xs leading-relaxed text-ink-2">
            <p className="font-semibold text-ink">尚未配置地图 Key，当前使用外部地图链接</p>
            <p className="mt-1 text-ink-3">
              如需在本页直接点选坐标并反查地址，请到「设置 → 地图服务」选择服务商并填写自备 Key（默认腾讯地图，系统不内嵌任何 Key）。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={mapSearchUrl(text, provider)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dbe3e8] bg-white px-3 font-medium text-brand-700 hover:bg-brand-50">
                <ExternalLink size={13} /> 在{providerLabel}搜索
              </a>
              <a href="/settings" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dbe3e8] bg-white px-3 font-medium text-ink-2 hover:bg-brand-50">
                <SettingsIcon size={13} /> 前往配置 Key
              </a>
            </div>
          </div>
        )}

        {text.trim() && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line-2 pt-3 text-[11.5px]">
            <a href={mapSearchUrl(text, provider)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-600 hover:text-brand-700">
              <ExternalLink size={12} /> 外部搜索
            </a>
            <a href={mapRouteUrl(settings?.shop_address || '', text, provider)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-600 hover:text-brand-700">
              <Navigation size={12} /> 路线规划{settings?.shop_address ? '（从店铺出发）' : ''}
            </a>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** 地址旁的地图入口：选点回填 + 按当前服务商打开路线规划 */
export function MapTools({
  address,
  settings,
  onPicked,
  compact = false,
}: {
  address: string
  settings?: Settings | null
  onPicked?: (address: string, lat?: number, lng?: number) => void
  compact?: boolean
}) {
  const { data: ownSettings } = useApi<Settings>(() => api.settings.get(), [])
  const cfg = settings ?? ownSettings
  const provider = mapProviderOf(cfg)
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className={compact ? 'flex flex-wrap items-center gap-2' : 'mt-1.5 flex flex-wrap items-center gap-2'}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-brand-600 hover:text-brand-700"
        >
          <MapPin size={12} /> 地图选点
        </button>
        {address.trim() && (
          <a
            href={mapRouteUrl(cfg?.shop_address || '', address, provider)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-brand-600 hover:text-brand-700"
          >
            <Navigation size={12} /> 路线规划
          </a>
        )}
      </div>
      <MapPicker
        open={open}
        onClose={() => setOpen(false)}
        address={address}
        onConfirm={(next, lat, lng) => onPicked?.(next, lat, lng)}
      />
    </>
  )
}
