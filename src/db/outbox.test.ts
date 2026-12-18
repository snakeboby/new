import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  outboxAdd,
  outboxAll,
  outboxClear,
  outboxCount,
  outboxDelete,
  outboxDropPendingFor,
  outboxHasPending,
  outboxPendingKeys,
} from './indexeddb'
import type { TableName } from '../types'

function entry(table: TableName, record_id: string) {
  return {
    table,
    record_id,
    op: 'upsert' as const,
    payload: { id: record_id },
    household_id: 'household-1',
    created_at: '2026-01-01T10:00:00.000Z',
    attempts: 0,
    last_error: null,
  }
}

describe('outbox (IndexedDB)', () => {
  beforeEach(async () => {
    await outboxClear()
  })

  it('добавляет запись и возвращает её из очереди', async () => {
    const id = await outboxAdd(entry('notes', 'note-1'))
    expect(typeof id).toBe('number')
    const all = await outboxAll()
    expect(all).toHaveLength(1)
    expect(all[0].record_id).toBe('note-1')
    expect(await outboxCount()).toBe(1)
  })

  it('outboxHasPending различает таблицы с одинаковым id', async () => {
    await outboxAdd(entry('notes', 'same-id'))
    expect(await outboxHasPending('notes', 'same-id')).toBe(true)
    expect(await outboxHasPending('chores', 'same-id')).toBe(false)
  })

  it('outboxPendingKeys возвращает ключи вида table:record_id', async () => {
    await outboxAdd(entry('notes', 'n1'))
    await outboxAdd(entry('chores', 'c1'))
    const keys = await outboxPendingKeys()
    expect(keys.has('notes:n1')).toBe(true)
    expect(keys.has('chores:c1')).toBe(true)
    expect(keys.size).toBe(2)
  })

  it('outboxDropPendingFor убирает только прошлые операции по этой записи', async () => {
    await outboxAdd(entry('notes', 'n1'))
    await outboxAdd(entry('notes', 'n1'))
    await outboxAdd(entry('notes', 'n2'))
    await outboxDropPendingFor('notes', 'n1')

    const all = await outboxAll()
    expect(all.map((e) => e.record_id)).toEqual(['n2'])
    expect(await outboxHasPending('notes', 'n1')).toBe(false)
    expect(await outboxHasPending('notes', 'n2')).toBe(true)
  })

  it('outboxDropPendingFor не трогает записи из другой таблицы', async () => {
    await outboxAdd(entry('notes', 'x'))
    await outboxAdd(entry('chores', 'x'))
    await outboxDropPendingFor('notes', 'x')
    const all = await outboxAll()
    expect(all).toHaveLength(1)
    expect(all[0].table).toBe('chores')
  })

  it('outboxDelete удаляет запись по номеру', async () => {
    const id = await outboxAdd(entry('shopping_items', 'item-1'))
    await outboxDelete(id)
    expect(await outboxCount()).toBe(0)
  })
})
