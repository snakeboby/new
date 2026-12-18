import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { OutboxEntry, Row, TableName } from '../types'

const DB_NAME = 'astra-home'
// v5: добавлены inventory, maintenance, speed_tests, guest_invites
const DB_VERSION = 5

export interface HelperDB extends DBSchema {
  households: { key: string; value: { id: string } & Record<string, unknown> }
  members: { key: string; value: { id: string } & Record<string, unknown> }
  shopping_lists: { key: string; value: { id: string } & Record<string, unknown> }
  shopping_items: { key: string; value: { id: string } & Record<string, unknown> }
  chores: { key: string; value: { id: string } & Record<string, unknown> }
  chore_subtasks: { key: string; value: { id: string } & Record<string, unknown> }
  events: { key: string; value: { id: string } & Record<string, unknown> }
  attachments: { key: string; value: { id: string } & Record<string, unknown> }
  activity_log: { key: string; value: { id: string } & Record<string, unknown> }
  notes: { key: string; value: { id: string } & Record<string, unknown> }
  network_devices: { key: string; value: { id: string } & Record<string, unknown> }
  network_checks: { key: string; value: { id: string } & Record<string, unknown> }
  inventory: { key: string; value: { id: string } & Record<string, unknown> }
  maintenance: { key: string; value: { id: string } & Record<string, unknown> }
  speed_tests: { key: string; value: { id: string } & Record<string, unknown> }
  guest_invites: { key: string; value: { id: string } & Record<string, unknown> }
  blobs: { key: string; value: { id: string; blob: Blob } }
  outbox: {
    key: number
    value: OutboxEntry
    indexes: { 'by-record': string; 'by-table': string }
  }
  meta: { key: string; value: { key: string; value: unknown } }
}

let dbPromise: Promise<IDBPDatabase<HelperDB>> | null = null

export function getDB(): Promise<IDBPDatabase<HelperDB>> {
  if (!dbPromise) {
    dbPromise = openDB<HelperDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        // Раздел «Расходы» удалён — убираем его store у существующих установок
        const names = db.objectStoreNames as DOMStringList
        if (names.contains('expenses')) {
          db.deleteObjectStore('expenses' as never)
        }
        const stores: TableName[] = [
          'households',
          'members',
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
        for (const name of stores) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id' })
          }
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const outbox = db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true })
          outbox.createIndex('by-record', ['table', 'record_id'])
          outbox.createIndex('by-table', 'table')
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' })
        }
      },
      blocked() {
        console.warn('[db] Обновление БД заблокировано другой вкладкой')
      },
      blocking() {
        // Новая вкладка хочет обновить схему — отпускаем соединение
        void dbPromise?.then((db) => db.close()).catch(() => {})
        dbPromise = null
      },
    })
    dbPromise.catch(() => {
      // не кэшируем отклонённый промис: следующая попытка откроет БД заново
      dbPromise = null
    })
  }
  return dbPromise
}

/* ---------- meta ---------- */

export async function metaGet<T>(key: string, fallback: T): Promise<T> {
  const db = await getDB()
  const row = await db.get('meta', key)
  return row ? (row.value as T) : fallback
}

export async function metaSet(key: string, value: unknown): Promise<void> {
  const db = await getDB()
  await db.put('meta', { key, value })
}

/* ---------- generic CRUD по таблицам ---------- */

export type StoreName =
  | 'households'
  | 'members'
  | 'shopping_lists'
  | 'shopping_items'
  | 'chores'
  | 'chore_subtasks'
  | 'events'
  | 'attachments'
  | 'activity_log'
  | 'notes'
  | 'network_devices'
  | 'network_checks'
  | 'inventory'
  | 'maintenance'
  | 'speed_tests'
  | 'guest_invites'

export async function getAll<T>(table: TableName): Promise<T[]> {
  const db = await getDB()
  return (await db.getAll(table)) as unknown as T[]
}

export async function getById<T>(table: TableName, id: string): Promise<T | undefined> {
  const db = await getDB()
  return (await db.get(table, id)) as unknown as T | undefined
}

export async function putRow(table: TableName, row: Row | Record<string, unknown>): Promise<void> {
  const db = await getDB()
  await db.put(table, row as { id: string } & Record<string, unknown>)
}

export async function putRows(
  table: TableName,
  rows: Array<Row | Record<string, unknown>>,
): Promise<void> {
  if (!rows.length) return
  const db = await getDB()
  const tx = db.transaction(table, 'readwrite')
  for (const row of rows) {
    tx.store.put(row as { id: string } & Record<string, unknown>)
  }
  await tx.done
}

export async function deleteRow(table: TableName, id: string): Promise<void> {
  const db = await getDB()
  await db.delete(table, id)
}

export async function clearTable(table: TableName): Promise<void> {
  const db = await getDB()
  await db.clear(table)
}

/* ---------- outbox ---------- */

export async function outboxAdd(entry: Omit<OutboxEntry, 'id'>): Promise<number> {
  const db = await getDB()
  return db.add('outbox', entry as OutboxEntry) as Promise<number>
}

export async function outboxAll(): Promise<OutboxEntry[]> {
  const db = await getDB()
  return db.getAll('outbox')
}

export async function outboxCount(): Promise<number> {
  const db = await getDB()
  return db.count('outbox')
}

export async function outboxDelete(id: number): Promise<void> {
  const db = await getDB()
  await db.delete('outbox', id)
}

export async function outboxUpdate(entry: OutboxEntry): Promise<void> {
  const db = await getDB()
  await db.put('outbox', entry)
}

export async function outboxClear(): Promise<void> {
  const db = await getDB()
  await db.clear('outbox')
}

/**
 * Убирает из очереди все предыдущие операции по той же записи.
 * Нужно, чтобы при серии правок одной записи в Supabase уехало только последнее состояние.
 */
export async function outboxDropPendingFor(table: TableName, recordId: string): Promise<void> {
  const db = await getDB()
  const entries = await db.getAllFromIndex('outbox', 'by-record')
  const ids = entries
    .filter((e) => e.table === table && e.record_id === recordId && e.id !== undefined)
    .map((e) => e.id as number)
  if (!ids.length) return
  const tx = db.transaction('outbox', 'readwrite')
  for (const id of ids) await tx.store.delete(id)
  await tx.done
}

/** Есть ли несохранённая на сервер операция по записи */
export async function outboxHasPending(table: TableName, recordId: string): Promise<boolean> {
  const db = await getDB()
  const entries = await db.getAllFromIndex('outbox', 'by-record')
  return entries.some((e) => e.table === table && e.record_id === recordId)
}

export async function outboxPendingKeys(): Promise<Set<string>> {
  const db = await getDB()
  const all = await db.getAll('outbox')
  return new Set(all.map((e) => `${e.table}:${e.record_id}`))
}

/* ---------- бинарные вложения (фото) ---------- */

export async function blobPut(id: string, blob: Blob): Promise<void> {
  const db = await getDB()
  await db.put('blobs', { id, blob })
}

export async function blobGet(id: string): Promise<Blob | undefined> {
  const db = await getDB()
  return (await db.get('blobs', id))?.blob
}

export async function blobDelete(id: string): Promise<void> {
  const db = await getDB()
  await db.delete('blobs', id)
}

export async function blobAllIds(): Promise<string[]> {
  const db = await getDB()
  return db.getAllKeys('blobs') as Promise<string[]>
}

export async function blobClear(): Promise<void> {
  const db = await getDB()
  await db.clear('blobs')
}