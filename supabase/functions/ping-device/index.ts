// Supabase Edge Function: ping-device
// ОПЦИОНАЛЬНО. Используется только если задеплоить её и указать VITE_PING_FUNCTION_URL.
// На бесплатном тарифе Supabase Edge Functions доступны в рамках free tier
// (до 500 000 вызовов в месяц) — это более чем достаточно для личных проверок.
//
// Деплой:
//   supabase functions deploy ping-device --no-verify-jwt
//
// Вызов:
//   GET {project-url}/functions/v1/ping-device?ip=192.168.1.1
//
// ВАЖНО: Supabase Edge Functions выполняются в облаке AWS/Supabase, а не в вашей
// локальной сети. Ping из облака до домашнего IP (192.168.x.x) не пройдёт —
// адрес находится за NAT. Поэтому функция честно возвращает online: null
// и сообщение о том, что локальный ping невозможен из облака.
//
// Для реального пинга из вне дома нужен либо VPN (Tailscale/WireGuard),
// либо публичный IP у устройства. В таком случае раскомментируйте блок ниже.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  const url = new URL(req.url)
  const ip = url.searchParams.get('ip')?.trim()

  if (!ip) {
    return json({ online: null, message: 'Не указан IP-адрес' }, 400)
  }

  // Приватные диапазоны из облака недостижимы — возвращаем честный ответ
  if (isPrivateIp(ip)) {
    return json({
      online: null,
      message: 'Локальный IP недоступен из облака. Используйте VPN (Tailscale) или отмечайте статус вручную.',
    })
  }

  // Публичный IP — пробуем TCP-коннект к порту 80/443 с таймаутом
  // (ICMP ping в Deno Deploy недоступен, поэтому используем TCP)
  const ports = [80, 443]
  for (const port of ports) {
    try {
      const conn = await Deno.connect({ hostname: ip, port })
      await conn.close()
      return json({ online: true, message: `Порт ${port} открыт` })
    } catch {
      // пробуем следующий порт
    }
  }

  return json({ online: false, message: 'Устройство не отвечает на порты 80/443' })
})

function isPrivateIp(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.')) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80')) return true
  return false
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}