import * as db from '../db/indexeddb'
import { notify } from './notifications'
import { fmtDateTime } from './utils'
import type { Chore, NetworkDevice } from '../types'

export const STALE_AFTER_HOURS = 48

const CHECK_INTERVAL_MS = 60_000

let timer: number | null = null
const notifiedChores = new Set<string>()

/** Устройства без проверки дольше N часов считаем «забытыми» */
export function isStale(device: NetworkDevice): boolean {
  if (!device.last_seen_at) return true
  const hours = (Date.now() - Date.parse(device.last_seen_at)) / 3_600_000
  return hours > STALE_AFTER_HOURS
}

export function staleLabel(device: NetworkDevice): string {
  if (!device.last_seen_at) return 'никогда не проверялся'
  return `проверялся ${fmtDateTime(device.last_seen_at)}`
}

/**
 * Планировщик локальных напоминаний:
 *  — задачи с наступившим сроком;
 *  — напоминание «проверить сеть» по интервалу из настроек.
 */
export function startReminders(): () => void {
  if (timer) window.clearInterval(timer)
  timer = window.setInterval(() => void runChecks(), CHECK_INTERVAL_MS)
  void runChecks()
  const onVisible = () => {
    if (document.visibilityState === 'visible') void runChecks()
  }
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    if (timer) window.clearInterval(timer)
    timer = null
    document.removeEventListener('visibilitychange', onVisible)
  }
}

async function runChecks(): Promise<void> {
  if (document.visibilityState !== 'visible') return
  const enabled = await db.metaGet<boolean>('notificationsEnabled', false)
  if (!enabled) return

  await checkChores()
  await checkNetwork()
}

async function checkChores(): Promise<void> {
  const chores = await db.getAll<Chore>('chores')
  const now = Date.now()
  for (const chore of chores) {
    if (!chore.next_due_at || chore.done_at) continue
    const due = Date.parse(chore.next_due_at)
    if (Number.isNaN(due) || due > now) continue
    // одно напоминание на задачу в сутки
    const key = `${chore.id}:${new Date(due).toDateString()}`
    if (notifiedChores.has(key)) continue
    notifiedChores.add(key)
    void notify('Задача по дому', chore.title, `chore-${chore.id}`)
  }
}

async function checkNetwork(): Promise<void> {
  const intervalHours = await db.metaGet<number>('networkReminderHours', 0)
  if (!intervalHours) return // 0 = выключено
  const last = await db.metaGet<number | null>('networkReminderAt', null)
  const now = Date.now()
  if (last && now - last < intervalHours * 3_600_000) return

  const devices = await db.getAll<NetworkDevice>('network_devices')
  const stale = devices.filter(isStale)
  await db.metaSet('networkReminderAt', now)
  if (!devices.length) return
  void notify(
    'Проверьте домашнюю сеть',
    stale.length
      ? `${stale.length} устройств(а) давно не проверялись: ${stale.map((d) => d.name).join(', ')}`
      : 'Пора отметить статус устройств',
    'network-check',
  )
}