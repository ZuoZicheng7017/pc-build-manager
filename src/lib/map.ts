import type { Settings } from '../../shared/types'

/** 合规地图服务商：仅腾讯 / 高德 / 百度 / 天地图，默认腾讯，绝不在代码中内嵌 key */
export type MapProvider = 'tencent' | 'amap' | 'baidu' | 'tianditu'

export const MAP_PROVIDERS: { key: MapProvider; label: string; hint: string }[] = [
  { key: 'tencent', label: '腾讯地图（默认）', hint: '在腾讯位置服务控制台申请 WebService / JavaScript Key' },
  { key: 'amap', label: '高德地图', hint: '在高德开放平台申请 Web 端（JS API）Key' },
  { key: 'baidu', label: '百度地图', hint: '在百度地图开放平台申请浏览器端 AK' },
  { key: 'tianditu', label: '天地图', hint: '在天地图开发者中心申请浏览器端 Token' },
]

export function mapProviderOf(settings?: Pick<Settings, 'map_provider'> | null): MapProvider {
  const p = settings?.map_provider
  return p === 'amap' || p === 'baidu' || p === 'tianditu' ? p : 'tencent'
}

export function mapKeyOf(settings?: Pick<Settings, 'map_key'> | null): string {
  return String(settings?.map_key ?? '').trim()
}

const enc = (value: string) => encodeURIComponent(value.trim())

/** 外部搜索链接：无需 key，符合合规要求 */
export function mapSearchUrl(address: string, provider: MapProvider): string {
  const q = enc(address)
  switch (provider) {
    case 'amap': return `https://uri.amap.com/search?keyword=${q}`
    case 'baidu': return `https://map.baidu.com/search/${q}/`
    case 'tianditu': return 'https://www.tianditu.gov.cn/'
    default: return `https://map.qq.com/?type=search&keyword=${q}`
  }
}

/** 外部驾车路线规划：起点优先使用店铺地址，未设置时仅指定终点 */
export function mapRouteUrl(from: string, to: string, provider: MapProvider): string {
  const t = enc(to)
  const f = enc(from)
  switch (provider) {
    case 'amap': return `https://ditu.amap.com/dir?type=car${from ? `&from[name]=${f}` : ''}&to[name]=${t}`
    case 'baidu': return `https://api.map.baidu.com/direction?destination=${t}&mode=driving&output=html${from ? `&origin=${f}` : ''}&src=pc-build-manager`
    case 'tianditu': return 'https://www.tianditu.gov.cn/'
    default: return `https://map.qq.com/?type=route&mode=1${from ? `&from=${f}` : ''}&to=${t}`
  }
}
