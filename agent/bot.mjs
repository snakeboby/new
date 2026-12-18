#!/usr/bin/env node
/**
 * Telegram-бот Astra Home.
 *
 * Запускается на компьютере / мини-сервере рядом со сканером сети (agent/scan.mjs).
 * Что умеет:
 *   1) Мониторинг доступности веб-страницы (monitorUrl): если сайт не отвечает
 *      monitorFailThreshold проверок подряд — присылает ⚠️ уведомление в привязанные
 *      Telegram-чаты; когда сайт снова поднялся — присылает ✅ сообщение.
 *   2) Команды в чате:
 *        /link КОД   — привязать этот чат к семье (код приглашения из приложения, экран «Семья»)
 *        /status     — состояние дома: сайт, устройства сети, задачи, покупки
 *        /shopping   — что осталось купить
 *        /chores     — просроченные и ближайшие задачи
 *        /unlink     — отвязать чат
 *        /help       — справка
 *
 * Запуск:
 *   node agent/bot.mjs --once            # одна проверка сайта (без Telegram), для теста
 *   node agent/bot.mjs                   # работать постоянно
 *   node agent/bot.mjs --config path.json
 *
 * Токен бота получается у @BotFather и кладётся в agent/config.json → telegramBotToken.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const HERE = dirname(fileURLToPath(import.meta.url))

const DEFAULTS = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  scannerEmail: 'scanner@home.local',
  scannerPassword: '',
  telegramBotToken: '',
  monitorUrl: '',
  monitorIntervalSeconds: 60,
  monitorTimeoutMs: 10000,
  monitorFailThreshold: 2,
  backupEnabled: true,
  backupIntervalDays: 7,
}

/** Таблицы, которые попадают в еженедельный бэкап */
const BACKUP_TABLES = [
  'shopping_lists',
  'shopping_items',
  'chores',
  'chore_subtasks',
  'events',
  'attachments',
  'activity_log',
  'notes',
  'network_devices',
  'network_checks',
  'inventory',
  'maintenance',
  'speed_tests',
  'guest_invites',
]

/* ---------- CLI ---------- */

const argv = process.argv.slice(2)
const ONCE = argv.includes('--once')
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

function loadConfig() {
  let raw = {}
  if (existsSync(CONFIG_PATH)) {
    try {
      raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
    } catch (e) {
      throw new Error(`Не удалось прочитать ${CONFIG_PATH}: ${e.message}`)
    }
  } else {
    throw new Error(
      `Не найден файл конфигурации ${CONFIG_PATH}.\n` +
        `Скопируйте agent/config.example.json в agent/config.json и заполните поля (см. README).`,
    )
  }
  const cfg = { ...DEFAULTS, ...raw }
  const required = ['supabaseUrl', 'supabaseAnonKey', 'scannerPassword', 'telegramBotToken']
  const missing = required.filter((k) => !cfg[k])
  if (missing.length) {
    throw new Error(`В ${CONFIG_PATH} не заполнены поля: ${missing.join(', ')}`)
  }
  return cfg
}

/** Простое файловое хранилище (сессия Supabase и offset Telegram) */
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

const statePath = resolve(HERE, '.bot-state.json')
const stateStore = fileStorage(statePath)
const getOffset = () => Number(stateStore.getItem('offset') ?? 0) || 0
const setOffset = (n) => stateStore.setItem('offset', n)

/* ---------- Telegram API ---------- */

function apiUrl(cfg, method) {
  return `https://api.telegram.org/bot${cfg.telegramBotToken}/${method}`
}

async function tgCall(cfg, method, payload, timeoutMs = 15000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(apiUrl(cfg, method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal: ctrl.signal,
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json.ok === false) {
      throw new Error(json.description || `HTTP ${res.status}`)
    }
    return json.result
  } finally {
    clearTimeout(timer)
  }
}

async function tgSend(cfg, chatId, text) {
  try {
    await tgCall(cfg, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    })
  } catch (e) {
    log(`Не удалось отправить сообщение в чат ${chatId}: ${e instanceof Error ? e.message : e}`)
  }
}

/** Отправка файла (резервной копии) в чат через multipart/form-data */
async function tgSendDocument(cfg, chatId, filename, content, caption) {
  const form = new FormData()
  form.append('chat_id', String(chatId))
  if (caption) form.append('caption', caption)
  form.append('document', new Blob([content], { type: 'application/json' }), filename)
  const res = await fetch(apiUrl(cfg, 'sendDocument'), {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60000),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || json.ok === false) {
    throw new Error(json.description || `HTTP ${res.status}`)
  }
}

/* ---------- Supabase ---------- */

function createBotClient(cfg) {
  const sessionPath = resolve(HERE, '.bot-session.json')
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'bot-auth',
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

  const signUp = await supabase.auth.signUp({
    email: cfg.scannerEmail,
    password: cfg.scannerPassword,
  })
  if (!signUp.error && signUp.data.session) {
    log(`Создан аккаунт бота: ${cfg.scannerEmail}`)
    return signUp.data.user
  }
  if (signUp.error && /already|registered|exists|существ/i.test(signUp.error.message)) {
    throw new Error(
      `Неверный пароль для ${cfg.scannerEmail}. Проверьте scannerPassword в agent/config.json`,
    )
  }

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

/** Присоединиться к семье по коду приглашения (бот становится участником «Telegram-бот») */
async function joinByCode(supabase, code) {
  const { data, error } = await supabase.rpc('join_household_by_code', {
    p_code: String(code).trim().toUpperCase(),
    p_display_name: 'Telegram-бот',
  })
  if (error) {
    if (/not found/i.test(error.message)) throw new Error('Код приглашения не найден')
    throw new Error(error.message)
  }
  return data
}

async function linkedChats(supabase, householdId) {
  const { data, error } = await supabase
    .from('telegram_links')
    .select('chat_id')
    .eq('household_id', householdId)
  if (error) throw new Error('Не удалось прочитать привязки чатов: ' + error.message)
  return (data ?? []).map((r) => r.chat_id)
}

/** Все привязанные чаты (для уведомлений о недоступности сайта) */
async function allLinkedChats(supabase) {
  const { data, error } = await supabase.from('telegram_links').select('chat_id')
  if (error) throw new Error('Не удалось прочитать привязки чатов: ' + error.message)
  return (data ?? []).map((r) => r.chat_id)
}

/* ---------- мониторинг сайта ---------- */

/** @returns {Promise<{ok: boolean, status: number|null, error: string, ms: number}>} */
async function checkUrl(url, timeoutMs) {
  const started = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'user-agent': 'HouseholdHelperBot/1.0' },
      signal: ctrl.signal,
    })
    // Сайт считаем доступным, если он ответил не 5xx
    const ok = res.status < 500
    return { ok, status: res.status, error: ok ? '' : `HTTP ${res.status}`, ms: Date.now() - started }
  } catch (e) {
    const aborted = e?.name === 'AbortError'
    return {
      ok: false,
      status: null,
      error: aborted ? `таймаут ${timeoutMs} мс` : e instanceof Error ? e.message : String(e),
      ms: Date.now() - started,
    }
  } finally {
    clearTimeout(timer)
  }
}

function fmtTimeRu(date) {
  return date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
}

function fmtDuration(ms) {
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h} ч ${m} мин`
  if (m > 0) return `${m} мин`
  return `${s} с`
}

/* ---------- команды ---------- */

function helpText() {
  return (
    '🏠 <b>Astra Home</b>\n\n' +
    'Команды:\n' +
    '/link КОД — привязать чат к семье (код приглашения — экран «Семья» в приложении)\n' +
    '/status — состояние дома\n' +
    '/shopping — что осталось купить\n' +
    '/chores — просроченные и ближайшие задачи\n' +
    '/unlink — отвязать этот чат\n' +
    '/help — эта справка\n\n' +
    'Бот также следит за доступностью сайта и сообщит, если он перестанет отвечать.'
  )
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

async function cmdLink(cfg, supabase, msg, code) {
  const chatId = msg.chat.id
  if (!code) {
    await tgSend(cfg, chatId, 'Укажите код приглашения: <code>/link ABC123</code>')
    return
  }
  const householdId = await joinByCode(supabase, code)
  const username = msg.from?.username ?? msg.from?.first_name ?? ''
  const { error } = await supabase.from('telegram_links').upsert(
    {
      id: randomUUID(),
      household_id: householdId,
      chat_id: chatId,
      username,
    },
    { onConflict: 'chat_id' },
  )
  if (error) throw new Error('Не удалось сохранить привязку: ' + error.message)
  await tgSend(
    cfg,
    chatId,
    '✅ Чат привязан к семье.\nТеперь сюда будут приходить уведомления о недоступности сайта. Попробуйте /status',
  )
}

async function cmdUnlink(cfg, supabase, msg) {
  const chatId = msg.chat.id
  const { error } = await supabase.from('telegram_links').delete().eq('chat_id', chatId)
  if (error) throw new Error('Не удалось отвязать чат: ' + error.message)
  await tgSend(cfg, chatId, 'Чат отвязан от семьи. Уведомления больше не приходят.')
}

async function cmdStatus(cfg, supabase, msg, monitorState) {
  const chatId = msg.chat.id
  const { data: link } = await supabase
    .from('telegram_links')
    .select('household_id')
    .eq('chat_id', chatId)
    .maybeSingle()
  if (!link) {
    await tgSend(cfg, chatId, 'Чат ещё не привязан. Отправьте <code>/link КОД</code> (код — на экране «Семья»).')
    return
  }
  const hhId = link.household_id
  const [devices, chores, items, lists] = await Promise.all([
    supabase.from('network_devices').select('status').eq('household_id', hhId),
    supabase.from('chores').select('title,next_due_at,done_at').eq('household_id', hhId),
    supabase.from('shopping_items').select('list_id,done').eq('household_id', hhId),
    supabase.from('shopping_lists').select('id,title').eq('household_id', hhId),
  ])

  const dev = devices.data ?? []
  const online = dev.filter((d) => d.status === 'online').length
  const offline = dev.filter((d) => d.status === 'offline').length
  const now = Date.now()
  const overdue = (chores.data ?? []).filter(
    (c) => !c.done_at && c.next_due_at && new Date(c.next_due_at).getTime() < now,
  )
  const leftItems = (items.data ?? []).filter((i) => !i.done).length
  const listCount = (lists.data ?? []).length

  const monitorLine = cfg.monitorUrl
    ? monitorState.up === null
      ? `Сайт: ещё не проверялся`
      : monitorState.up
        ? `Сайт: ✅ доступен`
        : `Сайт: ⚠️ НЕДОСТУПЕН (${esc(monitorState.lastError)})`
    : 'Сайт: мониторинг не настроен (monitorUrl)'

  const text =
    '🏠 <b>Состояние дома</b>\n' +
    `${monitorLine}\n` +
    `📶 Устройства: ${online} онлайн, ${offline} офлайн\n` +
    `🧹 Задачи: просрочено ${overdue.length}\n` +
    `🛒 Покупки: ${leftItems} осталось в ${listCount} списках\n` +
    `🕒 ${fmtTimeRu(new Date())}`

  await tgSend(cfg, chatId, text)
}

async function cmdShopping(cfg, supabase, msg) {
  const chatId = msg.chat.id
  const { data: link } = await supabase
    .from('telegram_links')
    .select('household_id')
    .eq('chat_id', chatId)
    .maybeSingle()
  if (!link) {
    await tgSend(cfg, chatId, 'Сначала привяжите чат: <code>/link КОД</code>')
    return
  }
  const hhId = link.household_id
  const [lists, items] = await Promise.all([
    supabase.from('shopping_lists').select('id,title').eq('household_id', hhId),
    supabase.from('shopping_items').select('list_id,name,qty,category,done').eq('household_id', hhId),
  ])
  const all = items.data ?? []
  const lines = []
  for (const l of lists.data ?? []) {
    const left = all.filter((i) => i.list_id === l.id && !i.done)
    if (!left.length) continue
    lines.push(`\n<b>${esc(l.title)}</b>`)
    for (const i of left) lines.push(`• ${esc(i.name)} — ${esc(i.qty)} шт`)
  }
  await tgSend(cfg, chatId, lines.length ? '🛒 <b>Купить</b>' + lines.join('\n') : '🛒 Списки покупок пусты — всё куплено!')
}

async function cmdChores(cfg, supabase, msg) {
  const chatId = msg.chat.id
  const { data: link } = await supabase
    .from('telegram_links')
    .select('household_id')
    .eq('chat_id', chatId)
    .maybeSingle()
  if (!link) {
    await tgSend(cfg, chatId, 'Сначала привяжите чат: <code>/link КОД</code>')
    return
  }
  const { data } = await supabase
    .from('chores')
    .select('title,next_due_at,done_at')
    .eq('household_id', link.household_id)
  const now = Date.now()
  const active = (data ?? []).filter((c) => !c.done_at && c.next_due_at)
  active.sort((a, b) => a.next_due_at.localeCompare(b.next_due_at))
  if (!active.length) {
    await tgSend(cfg, chatId, '🧹 Активных задач нет')
    return
  }
  const lines = active.slice(0, 20).map((c) => {
    const d = new Date(c.next_due_at)
    const overdue = d.getTime() < now
    const date = d.toLocaleDateString('ru-RU')
    return `${overdue ? '⚠️' : '•'} ${esc(c.title)} — ${overdue ? 'просрочено ' : 'до '}${date}`
  })
  await tgSend(cfg, chatId, '🧹 <b>Задачи по дому</b>\n' + lines.join('\n'))
}

async function handleUpdate(cfg, supabase, monitorState, update) {
  const msg = update.message
  if (!msg || !msg.text) return
  const text = String(msg.text).trim()
  if (!text.startsWith('/')) return
  const [rawCmd, ...rest] = text.split(/\s+/)
  const cmd = rawCmd.split('@')[0].toLowerCase()
  const arg = rest.join(' ').trim()

  try {
    if (cmd === '/start' || cmd === '/help') {
      await tgSend(cfg, msg.chat.id, helpText())
    } else if (cmd === '/link') {
      await cmdLink(cfg, supabase, msg, arg)
    } else if (cmd === '/unlink') {
      await cmdUnlink(cfg, supabase, msg)
    } else if (cmd === '/status') {
      await cmdStatus(cfg, supabase, msg, monitorState)
    } else if (cmd === '/shopping') {
      await cmdShopping(cfg, supabase, msg)
    } else if (cmd === '/chores') {
      await cmdChores(cfg, supabase, msg)
    } else {
      await tgSend(cfg, msg.chat.id, 'Не знаю такую команду. Список команд: /help')
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    log(`Ошибка команды ${cmd}:`, message)
    await tgSend(cfg, msg.chat.id, '❌ Ошибка: ' + esc(message))
  }
}

/* ---------- еженедельный автобэкап в Telegram ---------- */

async function backupLoop(cfg, supabase) {
  if (!cfg.backupEnabled) {
    log('Автобэкап выключен (backupEnabled: false)')
    return Promise.resolve()
  }
  const intervalMs = Math.max(1, Number(cfg.backupIntervalDays) || 7) * 86_400_000

  const makeBackup = async (householdId) => {
    const data = {}
    for (const table of BACKUP_TABLES) {
      const { data: rows, error } = await supabase
        .from(table)
        .select('*')
        .eq('household_id', householdId)
        .limit(5000)
      if (error) throw new Error(`${table}: ${error.message}`)
      data[table] = rows ?? []
    }
    return {
      app: 'astra-home',
      version: 1,
      exported_at: new Date().toISOString(),
      household_id: householdId,
      data,
    }
  }

  const task = (async () => {
    for (;;) {
      try {
        const last = Number(stateStore.getItem('lastBackupAt') ?? 0) || 0
        if (Date.now() - last >= intervalMs) {
          const { data: links, error } = await supabase
            .from('telegram_links')
            .select('chat_id, household_id')
          if (error) throw new Error('Не удалось прочитать привязки чатов: ' + error.message)

          const byHousehold = new Map()
          for (const l of links ?? []) {
            if (!byHousehold.has(l.household_id)) byHousehold.set(l.household_id, [])
            byHousehold.get(l.household_id).push(l.chat_id)
          }
          if (!byHousehold.size) {
            log('Автобэкап: нет привязанных чатов — пропускаем')
          } else {
            for (const [householdId, chats] of byHousehold) {
              try {
                const backup = await makeBackup(householdId)
                const json = JSON.stringify(backup, null, 1)
                const filename = `astra-home-backup-${new Date().toISOString().slice(0, 10)}.json`
                for (const chatId of chats) {
                  await tgSendDocument(
                    cfg,
                    chatId,
                    filename,
                    json,
                    '🗂 Еженедельная резервная копия Astra Home\nВосстановить: Настройки → Импорт JSON',
                  )
                }
                log(`Автобэкап отправлен: чатов ${chats.length}, размер ${Math.round(json.length / 1024)} КБ`)
              } catch (e) {
                log('Автобэкап для семьи не удался:', e instanceof Error ? e.message : e)
              }
            }
          }
          stateStore.setItem('lastBackupAt', Date.now())
        }
      } catch (e) {
        log('Ошибка автобэкапа:', e instanceof Error ? e.message : e)
      }
      await sleep(3_600_000)
    }
  })()
  return task
}

/* ---------- циклы ---------- */

async function pollLoop(cfg, supabase, monitorState) {
  let backoff = 2000
  for (;;) {
    try {
      const updates = await tgCall(
        cfg,
        'getUpdates',
        { offset: getOffset(), timeout: 25, allowed_updates: ['message'] },
        40000,
      )
      backoff = 2000
      if (Array.isArray(updates) && updates.length) {
        for (const u of updates) {
          setOffset(u.update_id + 1)
          await handleUpdate(cfg, supabase, monitorState, u)
        }
      }
    } catch (e) {
      log('Ошибка Telegram getUpdates:', e instanceof Error ? e.message : e)
      await sleep(backoff)
      backoff = Math.min(backoff * 2, 60000)
    }
  }
}

async function monitorLoop(cfg, supabase) {
  const state = { up: null, fails: 0, downSince: 0, lastError: '' }
  const monitorState = state
  if (!cfg.monitorUrl) {
    log('monitorUrl не задан — мониторинг сайта отключён')
    return { monitorState, task: Promise.resolve() }
  }
  log(`Мониторинг ${cfg.monitorUrl} каждые ${cfg.monitorIntervalSeconds} с`)

  const check = async () => {
    const res = await checkUrl(cfg.monitorUrl, cfg.monitorTimeoutMs)
    if (res.ok) {
      if (state.up === false) {
        const downFor = fmtDuration(Date.now() - state.downSince)
        log(`Сайт снова доступен (был недоступен ${downFor})`)
        try {
          const chats = await allLinkedChats(supabase)
          for (const chatId of chats) {
            await tgSend(
              cfg,
              chatId,
              `✅ Сайт снова доступен: ${esc(cfg.monitorUrl)}\nБыл недоступен ${downFor}.`,
            )
          }
        } catch (e) {
          log('Не удалось разослать уведомление о восстановлении:', e instanceof Error ? e.message : e)
        }
      } else {
        log(`Сайт доступен: HTTP ${res.status} за ${res.ms} мс`)
      }
      state.up = true
      state.fails = 0
      state.lastError = ''
      return
    }

    state.fails++
    state.lastError = res.error
    log(`Проверка сайта не удалась (${state.fails}/${cfg.monitorFailThreshold}): ${res.error}`)
    if (state.fails >= cfg.monitorFailThreshold && state.up !== false) {
      state.up = false
      state.downSince = Date.now()
      try {
        const chats = await allLinkedChats(supabase)
        if (!chats.length) log('Нет привязанных Telegram-чатов — уведомление отправить некому')
        for (const chatId of chats) {
          await tgSend(
            cfg,
            chatId,
            `⚠️ <b>Сайт недоступен!</b>\n${esc(cfg.monitorUrl)}\nОшибка: ${esc(res.error)}\nВремя: ${fmtTimeRu(new Date())}\n\nСледующая проверка через ${cfg.monitorIntervalSeconds} с.`,
          )
        }
      } catch (e) {
        log('Не удалось разослать уведомление о недоступности:', e instanceof Error ? e.message : e)
      }
    }
  }

  const task = (async () => {
    for (;;) {
      await check()
      await sleep(cfg.monitorIntervalSeconds * 1000)
    }
  })()

  return { monitorState, task }
}

async function main() {
  const cfg = loadConfig()

  if (ONCE) {
    if (!cfg.monitorUrl) {
      console.log('monitorUrl не задан в конфиге — проверять нечего')
      return
    }
    const res = await checkUrl(cfg.monitorUrl, cfg.monitorTimeoutMs)
    console.log(
      res.ok
        ? `✅ ${cfg.monitorUrl} доступен: HTTP ${res.status} за ${res.ms} мс`
        : `⚠️ ${cfg.monitorUrl} НЕДОСТУПЕН: ${res.error}`,
    )
    process.exitCode = res.ok ? 0 : 2
    return
  }

  const supabase = createBotClient(cfg)
  await ensureAuth(supabase, cfg)

  // Проверяем, что токен бота верный
  try {
    const me = await tgCall(cfg, 'getMe', {})
    log(`Бот запущен: @${me.username} (${me.first_name})`)
  } catch (e) {
    throw new Error(`Telegram не принял токен бота: ${e instanceof Error ? e.message : e}`)
  }

  // Параллельно: мониторинг сайта, автобэкап и приём команд
  const { monitorState, task: monitorTask } = await monitorLoop(cfg, supabase)
  const backupTask = await backupLoop(cfg, supabase)
  const pollTask = pollLoop(cfg, supabase, monitorState)
  await Promise.all([monitorTask, backupTask, pollTask])
}

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  main().catch((e) => {
    console.error('\n❌', e instanceof Error ? e.message : e)
    process.exitCode = 1
  })
}

export { checkUrl, loadConfig, handleUpdate }
