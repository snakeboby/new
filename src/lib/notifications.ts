/** Локальные уведомления через Notification API + Service Worker */

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

export function permission(): NotificationPermission | 'unsupported' {
  if (!notificationsSupported()) return 'unsupported'
  return Notification.permission
}

export async function requestPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notificationsSupported()) return 'unsupported'
  if (Notification.permission !== 'default') return Notification.permission
  try {
    return await Notification.requestPermission()
  } catch {
    return 'denied'
  }
}

/**
 * Показывает уведомление. Если страница свёрнута — пробуем showNotification у активного
 * service worker'а (работает, когда приложение установлено как PWA).
 */
export async function notify(title: string, body: string, tag?: string): Promise<void> {
  if (!notificationsSupported() || Notification.permission !== 'granted') return
  // Абсолютный URL иконки — корректно работает и при деплое в подпапку (GitHub Pages)
  const iconUrl = new URL('pwa-192x192.png', document.baseURI).href
  const options: NotificationOptions = {
    body,
    tag,
    icon: iconUrl,
    badge: iconUrl,
  }
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration()
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, options)
        return
      }
    }
    new Notification(title, options)
  } catch {
    // iOS Safari без установленного PWA не даёт показывать уведомления — молча выходим
  }
}