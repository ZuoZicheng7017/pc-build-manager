import type { MapProvider } from './map'

export interface MapPoint {
  lat: number
  lng: number
  address?: string
}

export interface MapPickerInstance {
  setCenter: (point: MapPoint) => void
  destroy: () => void
}

/** 按地址正向地理编码，返回中心点；失败时返回 null，由界面降级处理 */
export async function geocodeAddress(provider: MapProvider, key: string, address: string): Promise<MapPoint | null> {
  const w = window as unknown as Record<string, any>
  const keyParam = encodeURIComponent(key)
  try {
    if (provider === 'tencent') {
      await loadScript(`https://map.qq.com/api/gljs?v=1.exp&key=${keyParam}`, () => Boolean(w.TMap?.service?.Geocoder))
      const res: any = await new w.TMap.service.Geocoder({ key }).getLocation({ address })
      const loc = res?.result?.location
      return loc ? { lat: Number(loc.lat), lng: Number(loc.lng), address: res?.result?.title || address } : null
    }
    if (provider === 'amap') {
      await loadScript(`https://webapi.amap.com/maps?v=2.0&key=${keyParam}`, () => Boolean(w.AMap?.Map))
      return await new Promise<MapPoint | null>((resolve) => {
        w.AMap.plugin('AMap.Geocoder', () => {
          new w.AMap.Geocoder({}).getLocation(address, (status: string, result: any) => {
            const loc = status === 'complete' ? result?.location : null
            resolve(loc ? { lat: Number(loc.lat), lng: Number(loc.lng), address: result?.formattedAddress || address } : null)
          })
        })
      })
    }
    if (provider === 'baidu') {
      await loadScript(`https://api.map.baidu.com/api?v=3.0&ak=${keyParam}`, () => Boolean(w.BMap?.Geocoder))
      return await new Promise<MapPoint | null>((resolve) => {
        new w.BMap.Geocoder().getPoint(address, (point: any) => {
          resolve(point ? { lat: Number(point.lat), lng: Number(point.lng), address } : null)
        })
      })
    }
    const ds = encodeURIComponent(JSON.stringify({ keyWord: address }))
    const res = await (await fetch(`https://api.tianditu.gov.cn/geocoder?ds=${ds}&type=geocode&tk=${keyParam}`)).json()
    const loc = res?.location?.lonlat
    return loc ? { lat: Number(loc.lat), lng: Number(loc.lon), address: res?.location?.formatted_address || address } : null
  } catch {
    return null
  }
}

const loaded = new Map<string, Promise<void>>()

function loadScript(src: string, ready: () => boolean, timeoutMs = 12000): Promise<void> {
  if (ready()) return Promise.resolve()
  const existing = loaded.get(src)
  if (existing) return existing
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    const timer = window.setTimeout(() => {
      script.remove()
      loaded.delete(src)
      reject(new Error('地图脚本加载超时，请检查网络与 Key 配置'))
    }, timeoutMs)
    script.onload = () => {
      window.clearTimeout(timer)
      if (ready()) resolve()
      else {
        script.remove()
        loaded.delete(src)
        reject(new Error('地图服务不可用，请确认 Key 类型与域名白名单'))
      }
    }
    script.onerror = () => {
      window.clearTimeout(timer)
      script.remove()
      loaded.delete(src)
      reject(new Error('地图脚本加载失败，请检查网络与 Key 配置'))
    }
    document.head.appendChild(script)
  })
  loaded.set(src, promise)
  return promise
}

/** 按合规服务商动态加载官方 JS SDK；key 由用户自行填写，仅在其确认后发起请求 */
export async function createMapPicker(opts: {
  provider: MapProvider
  key: string
  container: HTMLElement
  initial: MapPoint
  onPick: (point: MapPoint) => void
}): Promise<MapPickerInstance> {
  const { provider, key, container, initial, onPick } = opts
  const w = window as unknown as Record<string, any>
  const keyParam = encodeURIComponent(key)

  if (provider === 'tencent') {
    await loadScript(`https://map.qq.com/api/gljs?v=1.exp&key=${keyParam}`, () => Boolean(w.TMap?.Map))
    const TMap = w.TMap
    const map = new TMap.Map(container, { center: new TMap.LatLng(initial.lat, initial.lng), zoom: 14 })
    const marker = new TMap.MultiMarker({ map, geometries: [] })
    const showMarker = (lat: number, lng: number) => {
      marker.setGeometries([{ id: 'pick', styleId: 'pick', position: new TMap.LatLng(lat, lng) }])
    }
    if (initial.lat && initial.lng) showMarker(initial.lat, initial.lng)
    map.on('click', (evt: any) => {
      const lat = Number(evt?.latLng?.lat)
      const lng = Number(evt?.latLng?.lng)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
      showMarker(lat, lng)
      const geocoder = TMap.service?.Geocoder ? new TMap.service.Geocoder({ key }) : null
      if (geocoder?.getAddress) {
        geocoder.getAddress({ location: evt.latLng })
          .then((res: any) => onPick({ lat, lng, address: res?.result?.address || '' }))
          .catch(() => onPick({ lat, lng }))
      } else onPick({ lat, lng })
    })
    return {
      setCenter: (p) => { map.setCenter(new TMap.LatLng(p.lat, p.lng)); showMarker(p.lat, p.lng) },
      destroy: () => { try { map.destroy() } catch { /* ignore */ } },
    }
  }

  if (provider === 'amap') {
    await loadScript(`https://webapi.amap.com/maps?v=2.0&key=${keyParam}`, () => Boolean(w.AMap?.Map))
    const AMap = w.AMap
    const map = new AMap.Map(container, { zoom: 14, center: [initial.lng, initial.lat] })
    const marker = new AMap.Marker({ map, position: [initial.lng, initial.lat] })
    map.on('click', (evt: any) => {
      const lng = Number(evt?.lnglat?.getLng?.())
      const lat = Number(evt?.lnglat?.getLat?.())
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
      marker.setPosition([lng, lat])
      AMap.plugin('AMap.Geocoder', () => {
        new AMap.Geocoder({}).getAddress([lng, lat], (_status: string, result: any) => {
          onPick({ lat, lng, address: result?.regeocode?.formattedAddress || '' })
        })
      })
    })
    return {
      setCenter: (p) => { map.setCenter([p.lng, p.lat]); marker.setPosition([p.lng, p.lat]) },
      destroy: () => { try { map.destroy() } catch { /* ignore */ } },
    }
  }

  if (provider === 'baidu') {
    await loadScript(`https://api.map.baidu.com/api?v=3.0&ak=${keyParam}`, () => Boolean(w.BMap?.Map))
    const BMap = w.BMap
    const map = new BMap.Map(container)
    map.centerAndZoom(new BMap.Point(initial.lng, initial.lat), 14)
    map.enableScrollWheelZoom(true)
    const marker = new BMap.Marker(new BMap.Point(initial.lng, initial.lat))
    map.addOverlay(marker)
    map.addEventListener('click', (evt: any) => {
      const pt = evt?.point
      if (!pt) return
      marker.setPoint(pt)
      new BMap.Geocoder().getLocation(pt, (r: any) => {
        onPick({ lat: Number(r?.lat ?? pt.lat), lng: Number(r?.lng ?? pt.lng), address: r?.address || '' })
      })
    })
    return {
      setCenter: (p) => { const pt = new BMap.Point(p.lng, p.lat); map.centerAndZoom(pt, 14); marker.setPoint(pt) },
      destroy: () => { /* 百度地图无显式 destroy，移除容器即可 */ },
    }
  }

  await loadScript(`https://api.tianditu.gov.cn/api?v=4.0&tk=${keyParam}`, () => Boolean(w.T?.Map))
  const T = w.T
  const map = new T.Map(container)
  map.centerAndZoom(new T.LngLat(initial.lng, initial.lat), 14)
  const marker = new T.Marker(new T.LngLat(initial.lng, initial.lat))
  map.addOverLay(marker)
  map.addEventListener('click', (evt: any) => {
    const lng = Number(evt?.lnglat?.lng)
    const lat = Number(evt?.lnglat?.lat)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
    map.removeOverLay(marker)
    const next = new T.Marker(new T.LngLat(lng, lat))
    map.addOverLay(next)
    const ds = encodeURIComponent(JSON.stringify({ lonlat: { lon: lng, lat } }))
    fetch(`https://api.tianditu.gov.cn/geocoder?ds=${ds}&type=geocode&tk=${keyParam}`)
      .then((r) => r.json())
      .then((j) => onPick({ lat, lng, address: j?.location?.formatted_address || '' }))
      .catch(() => onPick({ lat, lng }))
  })
  return {
    setCenter: (p) => map.centerAndZoom(new T.LngLat(p.lng, p.lat), 14),
    destroy: () => { try { map.destroy() } catch { /* ignore */ } },
  }
}
