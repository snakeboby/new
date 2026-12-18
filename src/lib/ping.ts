import { pingEnabled, pingFunctionUrl } from './supabase'

export interface PingResult {
  ok: boolean
  latencyMs: number | null
  message: string
}

/**
 * Честное ограничение браузера: сделать ICMP ping или WebRTC-«пинг» до устройства
 * из вкладки невозможно. Проверка доступности возможна только:
 *  1) вручную — пользователь отмечает статус сам (основной сценарий);
 *  2) через опциональную Supabase Edge Function, которая реально пингует адрес
 *     (см. supabase/functions/ping-device). Если она не задеплоена — функция возвращает null.
 */
export async function pingDevice(ip: string): Promise<PingResult | null> {
  if (!pingEnabled || !pingFunctionUrl) return null
  if (!ip) return { ok: false, latencyMs: null, message: 'Укажите IP-адрес устройства' }
  try {
    const url = `${pingFunctionUrl.replace(/\/$/, '')}?ip=${encodeURIComponent(ip)}`
    const started = performance.now()
    const res = await fetch(url, { method: 'GET' })
    const latencyMs = Math.round(performance.now() - started)
    if (!res.ok) return { ok: false, latencyMs: null, message: `Edge Function вернула ${res.status}` }
    const body = (await res.json()) as { online?: boolean }
    return {
      ok: Boolean(body.online),
      latencyMs,
      message: body.online ? 'Устройство отвечает' : 'Устройство не отвечает',
    }
  } catch (e) {
    return {
      ok: false,
      latencyMs: null,
      message: e instanceof Error ? `Ошибка проверки: ${e.message}` : 'Ошибка проверки',
    }
  }
}

export { pingEnabled }