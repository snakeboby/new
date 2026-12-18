import type { RealtimeChannel } from '@supabase/supabase-js'
import * as db from '../db/indexeddb'
import { supabase } from '../lib/supabase'
import type { Row, TableName } from '../types'
import { SYNC_TABLES } from '../types'
import { nowIso } from '../lib/utils'
import { resolvePull } from './merge'

export type SyncStatus = 'offline' | 'syncing' | 'online' | 'error' | 'local-only'

export interface SyncState {
  status: SyncStatus
  pending: number
  lastSyncAt: string | null
  error: string | null
  /** сколько изменений пришло от других устройств с момента последнего просмотра */
  remoteChanges: number
}

type Listener = (state: SyncState) => void
type RemoteListener = (table: TableName, recordId: string) => void

const PUSH_INTERVAL_MS = 60_000 // синхронизация каждую минуту

class SyncEngine {
  private listeners = new Set<Listener>()
  private remoteListeners = new Set<RemoteListener>()
  private channel: RealtimeChannel | null = null
  private timer: number | null = null
  private pushing = false
  private householdId: string | null = null
  private state: SyncState = {
    status: navigator.onLine ? 'online' : 'offline',
    pending: 0,
    lastSyncAt: null,
    error: null,
    remoteChanges: 0,
  }

  constructor() {
    window.addEventListener('online', () => {
      this.setState({ status: 'online', error: null })
      void this.flush()
    })
    window.addEventListener('offline', () => this.setState({ status: 'offline' }))
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void this.flush()
    })
  }

  getState(): SyncState {
    return this.state
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => this.listeners.delete(listener)
  }

  onRemote(listener: RemoteListener): () => void {
    this.remoteListeners.add(listener)
    return () => this.remoteListeners.delete(listener)
  }

  private setState(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l(this.state)
  }

  private markRemote(table: TableName, recordId: string): void {
    this.setState({ remoteChanges: this.state.remoteChanges + 1 })
    for (const l of this.remoteListeners) l(table, recordId)
  }

  acknowledgeRemote(): void {
    this.setState({ remoteChanges: 0 })
  }

  get household(): string | null {
    return this.householdId
  }

  /* ---------- жизненный цикл ---------- */

  async start(householdId: string): Promise<void> {
    this.householdId = householdId
    this.state = { ...this.state, lastSyncAt: null }
    await this.refreshPending()
    if (householdId === 'local-only') {
      // Локальный режим: сеть не используется
      this.setState({ status: 'local-only' })
      return
    }
    if (supabase) {
      this.subscribeRealtime(householdId)
      this.startTimer()
    } else {
      this.setState({ status: 'local-only' })
    }
    await this.flush()
  }

  async stop(): Promise<void> {
    this.householdId = null
    this.channel?.unsubscribe()
    this.channel = null
    if (this.timer) window.clearInterval(this.timer)
    this.timer = null
    this.remoteListeners.clear()
    this.setState({ status: navigator.onLine ? 'online' : 'offline', remoteChanges: 0 })
  }

  private startTimer(): void {
    if (this.timer) window.clearInterval(this.timer)
    // Автосинхронизация каждую минуту (push очереди + pull изменений).
    // Работает, пока приложение открыто; при возврате в фокус синхронизация
    // запускается дополнительно (см. visibilitychange выше).
    this.timer = window.setInterval(() => {
      void this.flush()
    }, PUSH_INTERVAL_MS)
  }

  private subscribeRealtime(householdId: string): void {
    if (!supabase) return
    this.channel?.unsubscribe()
    const ch = supabase.channel(`household-${householdId}`)
    for (const table of SYNC_TABLES) {
      ch.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `household_id=eq.${householdId}` },
        (payload) => {
          void this.handleRealtime(table, payload)
        },
      )
    }
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') this.setState({ status: 'online', error: null })
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        this.setState({ error: 'Realtime недоступен — используется периодическая синхронизация' })
      }
    })
    this.channel = ch
  }

  private async handleRealtime(table: TableName, payload: unknown): Promise<void> {
    const ev = payload as {
      eventType: 'INSERT' | 'UPDATE' | 'DELETE'
      new: Record<string, unknown>
      old: Record<string, unknown>
    }
    const id = (ev.new?.id ?? ev.old?.id) as string | undefined
    if (!id) return

    // Не перетираем локальные несохранённые правки
    if (await db.outboxHasPending(table, id)) return

    if (ev.eventType === 'DELETE') {
      await db.deleteRow(table, id)
    } else {
      await db.putRow(table, { ...ev.new, id } as Row)
    }
    this.markRemote(table, id)
    // локальная запись могла быть удалена у себя — уберём из очереди
    await db.outboxDropPendingFor(table, id).catch(() => undefined)
  }

  /* ---------- отправка локальных изменений ---------- */

  /**
   * Local-first: сначала пишем в IndexedDB, затем ставим в очередь отправки.
   * Возврат happens сразу — сеть не блокирует UI.
   */
  async enqueue(
    table: TableName,
    recordId: string,
    op: 'upsert' | 'delete',
    payload: Record<string, unknown> | null,
    householdId: string,
  ): Promise<void> {
    // В локальном режиме (без Supabase) очередь не нужна — данные уже в IndexedDB
    if (!supabase || householdId === 'local-only') return
    await db.outboxDropPendingFor(table, recordId)
    await db.outboxAdd({
      table,
      record_id: recordId,
      op,
      payload,
      household_id: householdId,
      created_at: nowIso(),
      attempts: 0,
      last_error: null,
    })
    await this.refreshPending()
    void this.flush()
  }

  private async refreshPending(): Promise<void> {
    this.setState({ pending: await db.outboxCount() })
  }

  async flush(): Promise<void> {
    if (!supabase || !navigator.onLine || this.pushing) return
    if (!this.householdId || this.householdId === 'local-only') return
    this.pushing = true
    try {
      const entries = await db.outboxAll()
      if (!entries.length) {
        this.setState({ status: 'online', error: null })
      }
      let failed = false
      for (const entry of entries) {
        const error = await this.sendEntry(entry)
        if (error) {
          failed = true
          await db.outboxUpdate({
            ...entry,
            id: entry.id!,
            attempts: entry.attempts + 1,
            last_error: error,
          })
          break
        }
        await db.outboxDelete(entry.id!)
      }
      await this.refreshPending()
      if (failed) {
        this.setState({ status: 'error', error: 'Часть изменений не отправлена — повторим позже' })
      } else {
        this.setState({ status: 'online', error: null, lastSyncAt: nowIso() })
        await this.pull()
      }
    } finally {
      this.pushing = false
      await this.refreshPending()
    }
  }

  private async sendEntry(entry: import('../types').OutboxEntry): Promise<string | null> {
    if (!supabase) return 'Supabase не настроен'
    if (entry.op === 'delete') {
      const { error } = await supabase.from(entry.table).delete().eq('id', entry.record_id)
      return error?.message ?? null
    }
    const { error } = await supabase.from(entry.table).upsert(entry.payload ?? {}, { onConflict: 'id' })
    return error?.message ?? null
  }

  /* ---------- загрузка с сервера ---------- */

  async pull(): Promise<void> {
    if (!supabase || !this.householdId || !navigator.onLine) return
    this.setState({ status: 'syncing' })
    try {
      const hh = this.householdId
      for (const table of SYNC_TABLES) {
        const { data, error } = await supabase
          .from(table)
          .select('*')
          .eq('household_id', hh)
          .limit(2000)
        if (error) throw new Error(`${table}: ${error.message}`)
        if (!data) continue

        const pending = await db.outboxPendingKeys()
        const local = await db.getAll<Record<string, unknown>>(table)
        const { toWrite, toDelete } = resolvePull(
          table,
          data as Array<Record<string, unknown>>,
          local,
          pending,
        )
        await db.putRows(table, toWrite)

        // удаляем локальные записи, которых уже нет на сервере (кроме несохранённых)
        for (const id of toDelete) await db.deleteRow(table, id)
      }
      this.setState({ status: 'online', error: null, lastSyncAt: nowIso() })
    } catch (e) {
      this.setState({ status: 'error', error: e instanceof Error ? e.message : 'Ошибка синхронизации' })
    }
  }

  /** Полная очистка локального кэша (используется при выходе из семьи / смене household) */
  async clearLocalData(): Promise<void> {
    for (const table of SYNC_TABLES) await db.clearTable(table)
    await db.blobClear()
    await db.outboxClear()
    await this.refreshPending()
  }
}

export const syncEngine = new SyncEngine()