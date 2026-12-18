#!/usr/bin/env node
/**
 * Локальный сканер домашней сети для Astra Home.
 *
 * Запускается на компьютере дома (Windows / macOS / Linux). Периодически:
 *   1) пингует все адреса в локальной подсети;
 *   2) читает ARP-таблицу (IP ↔ MAC);
 *   3) отправляет в Supabase найденные устройства, их статус (онлайн/офлайн),
 *      задержку и журнал проверок.
 *
 * Приложение на телефоне получает эти данные через Realtime/периодическую
 * синхронизацию — даже когда вы не дома.
 *
 * Запуск:
 *   node agent/scan.mjs --dry-run          # только показать, что видно в сети
 *   node agent/scan.mjs --once             # одно сканирование + отправка в Supabase
 *   node agent/scan.mjs                    # работать постоянно (интервал из конфига)
 *   node agent/scan.mjs --config path.json # другой файл конфигурации
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs'
import { networkInterfaces, hostname as osHostname } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const HERE = dirname(fileURLToPath(import.meta.url))
const AUTO_NOTE = 'Найдено сканером сети'

const DEFAULTS = {
  intervalSeconds: 60,
  pingTimeoutMs: 700,
  maxConcurrentPings: 40,
  checkLogEveryMinutes: 15,
  retentionDays: 30,
  resolveHostnames: true,
  subnet: '',
  scannerEmail: 'scanner@home.local',
  scannerPassword: '',
  inviteCode: 'MVH668',
  supabaseUrl: '',
  supabaseAnonKey: '',
  monitorUrl: 'https://new-xtdm.netlify.app/',
  telegramBotToken: '9019402946:AAGgSaBOQs71N4_46wkW3tnUyC5RFhNqBiI',
  speedTestEnabled: true,
  speedTestIntervalMinutes: 60,
  arrivalNotify: true,
}

/* ---------- CLI ---------- */

const argv = process.argv.slice(2)
const ONCE = argv.includes('--once')
const DRY_RUN = argv.includes('--dry-run')
const configArgIdx = argv.indexOf('--config')
const CONFIG_PATH =
  configArgIdx >= 0 && argv[configArgIdx + 1]
    ? resolve(argv[configArgIdx + 1])
    : resolve(HERE, 'config.json')

/* ---------- утилиты ---------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function log(...args) {
  const t = new Date().toLocaleTimeString('ru-RU')
  console.log(`[${t}]`, ...args)
}

function run(cmd, args, timeoutMs = 5000) {
  return new Promise((resolvePromise) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout, stderr) => {
        resolvePromise({ ok: !err, stdout: decodeOutput(stdout), stderr: decodeOutput(stderr) })
      },
    )
  })
}

const utf8Strict = new TextDecoder('utf-8', { fatal: true })
let cp866Decoder = null
try {
  cp866Decoder = new TextDecoder('ibm866')
} catch {
  cp866Decoder = null
}

/**
 * Консольные утилиты Windows (ping, ipconfig, arp) выводят текст в OEM-кодировке
 * (обычно cp866), а не в UTF-8. Пробуем UTF-8, при неудаче — cp866.
 */
function decodeOutput(buf) {
  if (!buf || !buf.length) return ''
  if (process.platform !== 'win32') return Buffer.from(buf).toString('utf8')
  try {
    return utf8Strict.decode(buf)
  } catch {
    try {
      return cp866Decoder ? cp866Decoder.decode(buf) : Buffer.from(buf).toString('utf8')
    } catch {
      return Buffer.from(buf).toString('utf8')
    }
  }
}

function isIpv4(s) {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(s) && s.split('.').every((p) => Number(p) >= 0 && Number(p) <= 255)
}

function ipToInt(ip) {
  return ip.split('.').reduce((acc, p) => ((acc << 8) + Number(p)) >>> 0, 0) >>> 0
}

function intToIp(n) {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.')
}

function normalizeMac(mac) {
  const m = String(mac ?? '').trim().toUpperCase().replace(/-/g, ':')
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(m) ? m : ''
}

function isUsableMac(mac) {
  if (!mac) return false
  if (mac === 'FF:FF:FF:FF:FF:FF' || mac === '00:00:00:00:00:00') return false
  const first = parseInt(mac.slice(0, 2), 16)
  // multicast-бит (01:00:5E…, 33:33…) — не реальный MAC устройства
  if (first & 1) return false
  return true
}

async function mapPool(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      const idx = next++
      if (idx >= items.length) return
      results[idx] = await fn(items[idx], idx)
    }
  })
  await Promise.all(workers)
  return results
}

/* ---------- конфигурация ---------- */

function loadConfig() {
  let raw = {}
  if (existsSync(CONFIG_PATH)) {
    try {
      raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
    } catch (e) {
      throw new Error(`Не удалось прочитать ${CONFIG_PATH}: ${e.message}`)
    }
  } else if (!DRY_RUN) {
    throw new Error(
      `Не найден файл конфигурации ${CONFIG_PATH}.\n` +
        `Скопируйте agent/config.example.json в agent/config.json и заполните поля (см. README).`,
    )
  }
  const cfg = { ...DEFAULTS, ...raw }
  if (!DRY_RUN) {
    const missing = ['supabaseUrl', 'supabaseAnonKey', 'inviteCode', 'scannerPassword'].filter(
      (k) => !cfg[k],
    )
    if (missing.length) {
      throw new Error(`В ${CONFIG_PATH} не заполнены поля: ${missing.join(', ')}`)
    }
  }
  return cfg
}

/* ---------- определение сети ---------- */

function getLocalNetworks() {
  const out = []
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      if (a.address.startsWith('169.254.')) continue // link-local без DHCP
      out.push({ name, address: a.address, netmask: a.netmask })
    }
  }
  return out
}

/** Предпочитаем приватные диапазоны (192.168/10/172.16-31) */
function pickInterface(list) {
  const score = (ip) => {
    if (ip.startsWith('192.168.')) return 0
    if (ip.startsWith('10.')) return 1
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2
    return 3
  }
  return [...list].sort((a, b) => score(a.address) - score(b.address))[0]
}

function prefixFromMask(netmask) {
  const m = ipToInt(netmask)
  return m.toString(2).replace(/0/g, '').length
}

/** Список IP-адресов для сканирования (без network/broadcast) */
function buildHostList(address, netmask, overrideSubnet) {
  let networkInt
  let prefix
  if (overrideSubnet) {
    const [net, p] = overrideSubnet.split('/')
    prefix = Math.max(8, Math.min(30, Number(p) || 24))
    const mask = prefix === 32 ? 0xffffffff : (~((1 << (32 - prefix)) - 1)) >>> 0
    networkInt = (ipToInt(net) & mask) >>> 0
  } else {
    prefix = prefixFromMask(netmask)
    if (!prefix || prefix < 8) prefix = 24
    // не сканируем подсети больше /24 — ограничиваемся своей /24
    prefix = Math.max(prefix, 24)
    const mask = prefix === 32 ? 0xffffffff : (~((1 << (32 - prefix)) - 1)) >>> 0
    networkInt = (ipToInt(address) & mask) >>> 0
  }
  const mask = prefix === 32 ? 0xffffffff : (~((1 << (32 - prefix)) - 1)) >>> 0
  const broadcast = (networkInt | (~mask >>> 0)) >>> 0
  const list = []
  for (let n = networkInt + 1; n < broadcast; n++) list.push(intToIp(n))
  return list
}

async function detectGateway() {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await run('ipconfig', [], 5000)
      const m = stdout.match(/(?:Основной шлюз|Default Gateway)[^:]*:\s*([0-9.]+)/i)
      if (m && isIpv4(m[1]) && m[1] !== '0.0.0.0') return m[1]
    } else if (process.platform === 'linux') {
      const { stdout } = await run('ip', ['route'], 3000)
      const m = stdout.match(/default via ([0-9.]+)/)
      if (m && isIpv4(m[1])) return m[1]
    } else {
      const { stdout } = await run('netstat', ['-rn'], 3000)
      const m = stdout.match(/^default\s+([0-9.]+)/m)
      if (m && isIpv4(m[1])) return m[1]
    }
  } catch {
    /* шлюз не критичен */
  }
  return null
}

/* ---------- ping и ARP ---------- */

async function pingHost(ip, timeoutMs) {
  const platform = process.platform
  let args
  if (platform === 'win32') args = ['-n', '1', '-w', String(timeoutMs), ip]
  else if (platform === 'darwin') args = ['-c', '1', '-W', String(timeoutMs), ip]
  else args = ['-c', '1', '-W', String(Math.max(1, Math.ceil(timeoutMs / 1000))), ip]

  const { stdout } = await run('ping', args, timeoutMs + 1800)
  const alive = /ttl[=\s]\d+/i.test(stdout)
  let latency = null
  if (alive) {
    const m = stdout.match(/(?:time|время|temps|zeit)[=<]\s*([\d.,]+)\s*(?:ms|мс)/i)
    if (m) latency = Math.round(Number(m[1].replace(',', '.')))
    else latency = 0 // ответ есть, но время < 1 мс
  }
  return { alive, latency }
}

async function resolveWindowsName(ip) {
  const { stdout } = await run('ping', ['-a', '-n', '1', '-w', '400', ip], 3000)
  // "Обмен пакетами с DESKTOP-ABC [192.168.1.5] ..." / "Pinging DESKTOP-ABC [192.168.1.5] ..."
  const esc = ip.replace(/\./g, '\\.')
  const m = stdout.match(new RegExp(`([^\\s\\[\\]]+)\\s+\\[${esc}\\]`))
  if (m && m[1] !== ip && !/^\d+(\.\d+){3}$/.test(m[1])) return m[1]
  return ''
}

async function readArpTable() {
  const map = new Map() // ip -> normalized mac
  const add = (ip, mac) => {
    const norm = normalizeMac(mac)
    if (isIpv4(ip) && isUsableMac(norm) && !map.has(ip)) map.set(ip, norm)
  }

  try {
    if (process.platform === 'linux') {
      const { stdout } = await run('ip', ['neigh'], 3000)
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/^([0-9.]+)\s+.*lladdr\s+([0-9a-f:]{17})/i)
        if (m) add(m[1], m[2])
      }
      if (map.size) return map
    }
    const args = process.platform === 'win32' ? ['-a'] : ['-an']
    const { stdout } = await run('arp', args, 3000)
    for (const line of stdout.split(/\r?\n/)) {
      // Windows: 192.168.1.1   aa-bb-cc-dd-ee-ff   динамический
      // macOS:   ? (192.168.1.1) at aa:bb:cc:dd:ee:ff on en0 ifscope [ethernet]
      const m =
        line.match(/^\s*([0-9.]+)\s+([0-9a-f]{2}(?:[-:][0-9a-f]{2}){5})/i) ||
        line.match(/\(([0-9.]+)\)\s+at\s+([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i)
      if (m) add(m[1], m[2])
    }
  } catch {
    /* ARP недоступен — работаем без MAC */
  }
  return map
}

/* ---------- сканирование ---------- */

async function scanNetwork(cfg) {
  const ifaces = getLocalNetworks()
  if (!ifaces.length) throw new Error('Не найдено активных IPv4-интерфейсов')
  const iface = pickInterface(ifaces)
  const gateway = await detectGateway()
  const hosts = buildHostList(iface.address, iface.netmask, cfg.subnet)
  const hostSet = new Set(hosts)

  log(`Сканирую ${hosts.length} адресов: ${iface.name} ${iface.address} (шлюз: ${gateway ?? 'не определён'})`)

  const pinged = await mapPool(hosts, cfg.maxConcurrentPings, async (ip) => ({
    ip,
    ...(await pingHost(ip, cfg.pingTimeoutMs)),
  }))
  const alive = pinged.filter((p) => p.alive)
  const arp = await readArpTable()

  const found = new Map() // ip -> host
  for (const p of alive) {
    found.set(p.ip, { ip: p.ip, mac: arp.get(p.ip) ?? '', latency: p.latency, note: 'Автосканирование' })
  }

  // Windows по умолчанию блокирует ICMP, но отвечает на ARP.
  // Свежая ARP-запись после ping-запроса = устройство в сети.
  if (process.platform === 'win32') {
    for (const [ip, mac] of arp) {
      if (found.has(ip) || !hostSet.has(ip)) continue
      found.set(ip, { ip, mac, latency: null, note: 'Автосканирование: отвечает на ARP, ICMP закрыт' })
    }
  }

  const list = [...found.values()]
  if (cfg.resolveHostnames && process.platform === 'win32' && list.length) {
    await mapPool(list, 10, async (h) => {
      h.hostname = await resolveWindowsName(h.ip)
    })
  }

  log(`Найдено в сети: ${list.length}`)
  return {
    hosts: list,
    gateway,
    selfIp: iface.address,
    scanned: hosts.length,
    interfaceName: iface.name,
  }
}

function printScan(scan) {
  const rows = scan.hosts.map((h) => ({
    IP: h.ip,
    MAC: h.mac || '—',
    мс: h.latency ?? '—',
    Имя: h.hostname || (h.ip === scan.gateway ? '(роутер)' : h.ip === scan.selfIp ? '(этот ПК)' : ''),
  }))
  console.table(rows)
  console.log(`Шлюз: ${scan.gateway ?? 'не определён'} · этот ПК: ${scan.selfIp}`)
}

/* ---------- Supabase ---------- */

function fileStorage(path) {
  const readAll = () => {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      return {}
    }
  }
  const writeAll = (all) => {
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, JSON.stringify(all), { mode: 0o600 })
    } catch {
      /* не критично */
    }
  }
  return {
    getItem: (key) => readAll()[key] ?? null,
    setItem: (key, value) => {
      const all = readAll()
      all[key] = value
      writeAll(all)
    },
    removeItem: (key) => {
      const all = readAll()
      delete all[key]
      writeAll(all)
    },
  }
}

function createScannerClient(cfg) {
  const sessionPath = resolve(HERE, '.session.json')
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'scanner-auth',
      storage: fileStorage(sessionPath),
    },
  })
}

async function ensureAuth(supabase, cfg) {
  const { data } = await supabase.auth.getSession()
  if (data.session?.user) return data.session.user

  const signIn = await supabase.auth.signInWithPassword({
    email: cfg.scannerEmail,
    password: cfg.scannerPassword,
  })
  if (!signIn.error && signIn.data.session) return signIn.data.user

  // Аккаунта ещё нет — регистрируем
  const signUp = await supabase.auth.signUp({
    email: cfg.scannerEmail,
    password: cfg.scannerPassword,
  })
  if (!signUp.error && signUp.data.session) {
    log(`Создан аккаунт сканера: ${cfg.scannerEmail}`)
    return signUp.data.user
  }
  if (signUp.error && /already|registered|exists|существ/i.test(signUp.error.message)) {
    throw new Error(
      `Неверный пароль для ${cfg.scannerEmail}. Проверьте scannerPassword в agent/config.json`,
    )
  }

  // В проекте включено подтверждение email — используем анонимный вход
  const anon = await supabase.auth.signInAnonymously()
  if (!anon.error && anon.data.session) {
    log('Вход выполнен анонимно (подтверждение email в Supabase включено)')
    return anon.data.user
  }

  throw new Error(
    'Не удалось войти в Supabase: ' +
      (signIn.error?.message || signUp.error?.message || anon.error?.message || 'неизвестная ошибка'),
  )
}

async function joinHousehold(supabase, cfg) {
  const { data, error } = await supabase.rpc('join_household_by_code', {
    p_code: String(cfg.inviteCode).trim().toUpperCase(),
    p_display_name: 'Сканер сети',
  })
  if (error) {
    const msg = error.message.toLowerCase()
    if (msg.includes('not found')) {
      throw new Error(`Код приглашения «${cfg.inviteCode}» не найден. Проверьте inviteCode в agent/config.json`)
    }
    throw new Error('Не удалось присоединиться к семье: ' + error.message)
  }
  return data
}

async function uploadScan(supabase, householdId, scan, cfg, state) {
  const now = new Date()
  const nowIso = now.toISOString()

  const { data: existing, error: e1 } = await supabase
    .from('network_devices')
    .select('*')
    .eq('household_id', householdId)
  if (e1) throw new Error('Не удалось прочитать устройства: ' + e1.message)

  const byMac = new Map()
  const byIp = new Map()
  for (const d of existing ?? []) {
    if (d.mac) byMac.set(normalizeMac(d.mac), d)
    if (d.ip) byIp.set(d.ip, d)
  }

  const since = new Date(now.getTime() - cfg.checkLogEveryMinutes * 60_000).toISOString()
  const { data: recent } = await supabase
    .from('network_checks')
    .select('device_id')
    .eq('household_id', householdId)
    .gte('checked_at', since)
  const recentlyLogged = new Set((recent ?? []).map((c) => c.device_id))

  const seen = new Set()
  const checks = []
  const arrivals = []
  let created = 0
  let updated = 0

  for (const h of scan.hosts) {
    const device = (h.mac && byMac.get(normalizeMac(h.mac))) || byIp.get(h.ip) || null

    if (device) {
      seen.add(device.id)
      // «Пришёл домой»: устройство-телефон с флагом notify_arrival вернулось в сеть
      if (device.notify_arrival && device.status !== 'online') arrivals.push(device)
      const patch = { updated_at: nowIso, status: 'online', last_seen_at: nowIso }
      if (h.mac && !device.mac) patch.mac = h.mac
      if (h.ip !== device.ip) patch.ip = h.ip
      // авто-имя обновляем, только если пользователь его не менял
      if (h.hostname && String(device.notes ?? '').includes(AUTO_NOTE) && /^Устройство /.test(device.name)) {
        patch.name = h.hostname
      }
      const { error } = await supabase.from('network_devices').update(patch).eq('id', device.id)
      if (error) {
        log(`Не удалось обновить «${device.name}»: ${error.message}`)
        continue
      }
      updated++
      if (device.status !== 'online' || !recentlyLogged.has(device.id)) {
        checks.push({
          id: crypto.randomUUID(),
          household_id: householdId,
          device_id: device.id,
          checked_at: nowIso,
          is_online: true,
          latency_ms: h.latency,
          note: h.note || 'Автосканирование',
        })
      }
      continue
    }

    // Новое устройство
    const isRouter = h.ip === scan.gateway
    const isSelf = h.ip === scan.selfIp
    const name = isRouter
      ? 'Роутер'
      : h.hostname || (isSelf ? osHostname() : `Устройство ${h.ip.split('.').pop()}`)
    const row = {
      id: crypto.randomUUID(),
      household_id: householdId,
      name,
      type: isRouter ? 'router' : isSelf ? 'laptop' : 'other',
      ip: h.ip,
      mac: h.mac || '',
      location: '',
      status: 'online',
      last_seen_at: nowIso,
      notes: AUTO_NOTE,
      updated_at: nowIso,
    }
    const { data: ins, error } = await supabase.from('network_devices').insert(row).select().single()
    if (error) {
      log(`Не удалось добавить ${h.ip}: ${error.message}`)
      continue
    }
    seen.add(ins.id)
    created++
    log(`+ Новое устройство: ${ins.name} (${h.ip}${h.mac ? ', ' + h.mac : ''})`)
    checks.push({
      id: crypto.randomUUID(),
      household_id: householdId,
      device_id: ins.id,
      checked_at: nowIso,
      is_online: true,
      latency_ms: h.latency,
      note: 'Автосканирование: новое устройство',
    })
  }

  // Отмечаем офлайн те, что не нашлись (только если сеть реально просканирована)
  if (scan.hosts.length > 0) {
    for (const d of existing ?? []) {
      if (seen.has(d.id)) continue
      if (d.status !== 'offline') {
        const { error } = await supabase
          .from('network_devices')
          .update({ status: 'offline', updated_at: nowIso })
          .eq('id', d.id)
        if (error) continue
        checks.push({
          id: crypto.randomUUID(),
          household_id: householdId,
          device_id: d.id,
          checked_at: nowIso,
          is_online: false,
          latency_ms: null,
          note: 'Автосканирование: не отвечает',
        })
      } else if (!recentlyLogged.has(d.id)) {
        checks.push({
          id: crypto.randomUUID(),
          household_id: householdId,
          device_id: d.id,
          checked_at: nowIso,
          is_online: false,
          latency_ms: null,
          note: 'Автосканирование: не отвечает',
        })
      }
    }
  }

  if (checks.length) {
    const { error } = await supabase.from('network_checks').insert(checks)
    if (error) log('Не удалось записать журнал проверок: ' + error.message)
  }

  // Уведомления «пришёл домой» в Telegram
  if (arrivals.length && cfg.arrivalNotify) {
    await notifyArrivals(supabase, householdId, arrivals, cfg)
  }

  // Раз в час чистим старые записи журнала
  if (!state.lastCleanup || now.getTime() - state.lastCleanup > 3_600_000) {
    state.lastCleanup = now.getTime()
    const cutoff = new Date(now.getTime() - cfg.retentionDays * 86_400_000).toISOString()
    await supabase
      .from('network_checks')
      .delete()
      .eq('household_id', householdId)
      .lt('checked_at', cutoff)
    await supabase
      .from('speed_tests')
      .delete()
      .eq('household_id', householdId)
      .lt('measured_at', new Date(now.getTime() - 90 * 86_400_000).toISOString())
  }

  log(
    `Готово: в сети ${scan.hosts.length}, новых ${created}, обновлено ${updated}, ` +
      `офлайн ${(existing?.length ?? 0) - seen.size < 0 ? 0 : (existing?.length ?? 0) - seen.size}, ` +
      `записей в журнал ${checks.length}`,
  )
}

/* ---------- Telegram: «пришёл домой» ---------- */

async function tgSend(cfg, chatId, text) {
  if (!cfg.telegramBotToken) return
  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) log(`Telegram HTTP ${res.status}`)
  } catch (e) {
    log('Telegram: ' + (e instanceof Error ? e.message : e))
  }
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

async function notifyArrivals(supabase, householdId, arrivals, cfg) {
  try {
    const { data: links } = await supabase
      .from('telegram_links')
      .select('chat_id')
      .eq('household_id', householdId)
    const chats = (links ?? []).map((l) => l.chat_id)
    if (!chats.length) return

    const now = new Date()
    const endOfDay = new Date(now)
    endOfDay.setHours(23, 59, 59, 999)
    const [chores, items, events] = await Promise.all([
      supabase.from('chores').select('title,next_due_at,done_at').eq('household_id', householdId),
      supabase.from('shopping_items').select('done').eq('household_id', householdId),
      supabase.from('events').select('title,date,yearly').eq('household_id', householdId),
    ])

    const active = (chores.data ?? []).filter((c) => !c.done_at && c.next_due_at)
    const overdue = active.filter((c) => new Date(c.next_due_at) < now)
    const today = active.filter(
      (c) => new Date(c.next_due_at) >= now && new Date(c.next_due_at) <= endOfDay,
    )
    const toBuy = (items.data ?? []).filter((i) => !i.done).length
    const mmdd = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const todayEvents = (events.data ?? []).filter(
      (e) => String(e.date).slice(5, 10) === mmdd && (e.yearly || String(e.date).slice(0, 10) === now.toISOString().slice(0, 10)),
    )

    for (const device of arrivals) {
      const lines = [`🏠 <b>${escHtml(device.name)} — снова дома</b>`]
      if (overdue.length) {
        lines.push(`⚠️ Просрочено задач: ${overdue.length}`)
        for (const c of overdue.slice(0, 5)) lines.push(`• ${escHtml(c.title)}`)
      }
      if (today.length) {
        lines.push(`🧹 Задачи на сегодня: ${today.length}`)
        for (const c of today.slice(0, 5)) lines.push(`• ${escHtml(c.title)}`)
      }
      if (!overdue.length && !today.length) lines.push('🧹 Задач на сегодня нет')
      if (toBuy > 0) lines.push(`🛒 Купить товаров: ${toBuy}`)
      for (const e of todayEvents.slice(0, 3)) lines.push(`📅 Сегодня: ${escHtml(e.title)}`)
      for (const chatId of chats) await tgSend(cfg, chatId, lines.join('\n'))
    }
    log(`Отправлено уведомлений «пришёл домой»: ${arrivals.length}`)
  } catch (e) {
    log('Не удалось отправить уведомление «пришёл домой»: ' + (e instanceof Error ? e.message : e))
  }
}

/* ---------- замер скорости интернета (Cloudflare, бесплатно) ---------- */

const round1 = (n) => Math.round(n * 10) / 10

async function measureSpeed() {
  let pingMs = null
  try {
    const t0 = Date.now()
    const r = await fetch('https://speed.cloudflare.com/__down?bytes=0', {
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    })
    await r.arrayBuffer()
    pingMs = Date.now() - t0
  } catch {
    /* пинг не критичен */
  }

  const dlBytes = 10_000_000
  const t1 = Date.now()
  const dlRes = await fetch(`https://speed.cloudflare.com/__down?bytes=${dlBytes}`, {
    signal: AbortSignal.timeout(40000),
    cache: 'no-store',
  })
  if (!dlRes.ok) throw new Error(`HTTP ${dlRes.status}`)
  const dlBuf = await dlRes.arrayBuffer()
  const dlSec = Math.max(0.001, (Date.now() - t1) / 1000)
  const download = round1((dlBuf.byteLength * 8) / dlSec / 1e6)

  const ulBytes = 3_000_000
  const body = new Uint8Array(ulBytes)
  const t2 = Date.now()
  const ulRes = await fetch('https://speed.cloudflare.com/__up', {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(40000),
  })
  if (!ulRes.ok) throw new Error(`HTTP ${ulRes.status}`)
  await ulRes.arrayBuffer().catch(() => null)
  const ulSec = Math.max(0.001, (Date.now() - t2) / 1000)
  const upload = round1((ulBytes * 8) / ulSec / 1e6)

  return { download_mbps: download, upload_mbps: upload, ping_ms: pingMs }
}

async function maybeSpeedTest(supabase, householdId, cfg, state) {
  if (!cfg.speedTestEnabled) return
  const now = Date.now()
  const intervalMs = Math.max(5, Number(cfg.speedTestIntervalMinutes) || 60) * 60_000
  if (state.lastSpeedTest && now - state.lastSpeedTest < intervalMs) return
  state.lastSpeedTest = now
  try {
    const res = await measureSpeed()
    const { error } = await supabase.from('speed_tests').insert({
      id: crypto.randomUUID(),
      household_id: householdId,
      measured_at: new Date().toISOString(),
      download_mbps: res.download_mbps,
      upload_mbps: res.upload_mbps,
      ping_ms: res.ping_ms,
      note: 'Сканер сети',
    })
    if (error) log('Не удалось сохранить замер скорости: ' + error.message)
    else
      log(
        `Скорость интернета: ↓ ${res.download_mbps} Мбит/с, ↑ ${res.upload_mbps} Мбит/с` +
          (res.ping_ms !== null ? `, пинг ${res.ping_ms} мс` : ''),
      )
  } catch (e) {
    log('Замер скорости не удался: ' + (e instanceof Error ? e.message : e))
  }
}

/* ---------- основной цикл ---------- */

async function syncOnce(cfg, state) {
  const scan = await scanNetwork(cfg)
  if (DRY_RUN) {
    printScan(scan)
    return
  }
  if (!state.supabase) state.supabase = createScannerClient(cfg)
  await ensureAuth(state.supabase, cfg)
  if (!state.householdId) {
    state.householdId = await joinHousehold(state.supabase, cfg)
    log(`Семья подключена: ${state.householdId}`)
  }
  await uploadScan(state.supabase, state.householdId, scan, cfg, state)
  await maybeSpeedTest(state.supabase, state.householdId, cfg, state)
}

async function main() {
  const cfg = loadConfig()
  const state = {}

  if (DRY_RUN || ONCE) {
    await syncOnce(cfg, state)
    return
  }

  log(`Сканер запущен. Интервал: ${cfg.intervalSeconds} с. Ctrl+C — остановить.`)
  for (;;) {
    try {
      await syncOnce(cfg, state)
    } catch (e) {
      log('Ошибка:', e instanceof Error ? e.message : e)
      // сброс сессии, если проблема с доступом
      if (/jwt|token|auth|не удалось войти/i.test(String(e?.message ?? ''))) {
        state.householdId = null
      }
    }
    await sleep(cfg.intervalSeconds * 1000)
  }
}

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  main().catch((e) => {
    console.error('\n❌', e instanceof Error ? e.message : e)
    process.exitCode = 1
  })
}

export { detectGateway, pingHost, readArpTable, scanNetwork, loadConfig, run }