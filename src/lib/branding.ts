/** 浏览器标签页 / 添加到主屏幕的图标跟随当前账户头像；PWA manifest 由服务端按登录账户动态生成 */
export function applyBrandIcon(avatarUrl: string, label: string): void {
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  const apple = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')
  const nativeTitle = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]')
  if (avatarUrl) {
    icon?.setAttribute('href', avatarUrl)
    icon?.removeAttribute('type')
    apple?.setAttribute('href', avatarUrl)
  } else {
    icon?.setAttribute('href', '/icon-260.svg')
    icon?.setAttribute('type', 'image/svg+xml')
    apple?.setAttribute('href', '/icon-260.png')
  }
  nativeTitle?.setAttribute('content', label || '装机管家')
}
