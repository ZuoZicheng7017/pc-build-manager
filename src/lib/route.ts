/** 从地址中粗略提取区域（区/县/镇/街道），用于当天上门路线分组排序 */
export function areaOf(address?: string | null): string {
  const text = (address || '').trim()
  if (!text) return '未填写地址'
  const district = text.match(/([\u4e00-\u9fa5]{2,6}(?:区|县|镇|街道|开发区))/)
  if (district) return district[1]
  const city = text.match(/([\u4e00-\u9fa5]{2,6}市)/)
  return city ? city[1] : '其他区域'
}

export function groupByArea<T extends { address?: string | null; appointment_at: string }>(orders: T[]): { area: string; orders: T[] }[] {
  const map = new Map<string, T[]>()
  for (const order of orders) {
    const area = areaOf(order.address)
    const list = map.get(area) ?? []
    list.push(order)
    map.set(area, list)
  }
  return [...map.entries()]
    .map(([area, list]) => ({
      area,
      orders: [...list].sort((a, b) => a.appointment_at.localeCompare(b.appointment_at)),
    }))
    .sort((a, b) => b.orders.length - a.orders.length || a.area.localeCompare(b.area, 'zh-CN'))
}

/** 外部地图搜索链接（高德网页版，无需内嵌地图 SDK 与密钥） */
export function mapSearchUrl(address?: string | null): string {
  return `https://uri.amap.com/search?keyword=${encodeURIComponent((address || '').trim())}&callnative=0`
}
