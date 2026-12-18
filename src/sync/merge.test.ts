import { describe, expect, it } from 'vitest'
import { resolvePull, shouldKeepLocal } from './merge'

const row = (id: string, updated_at: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  ...(updated_at !== null ? { updated_at } : {}),
  ...extra,
})

const T1 = '2026-01-01T10:00:00.000Z'
const T2 = '2026-01-01T11:00:00.000Z'

describe('shouldKeepLocal', () => {
  it('локальная копия новее — оставляем локальную', () => {
    expect(shouldKeepLocal(row('a', T1), row('a', T2))).toBe(true)
  })

  it('серверная копия новее — пишем серверную', () => {
    expect(shouldKeepLocal(row('a', T2), row('a', T1))).toBe(false)
  })

  it('даты равны — пишем серверную (идемпотентно)', () => {
    expect(shouldKeepLocal(row('a', T1), row('a', T1))).toBe(false)
  })

  it('у серверной нет даты — она не считается свежее локальной', () => {
    expect(shouldKeepLocal(row('a', null), row('a', T2))).toBe(false)
  })

  it('у локальной нет даты, а у серверной есть — побеждает серверная', () => {
    expect(shouldKeepLocal(row('a', T1), row('a', null))).toBe(true)
  })

  it('дат нет ни у кого — пишем серверную', () => {
    expect(shouldKeepLocal(row('a', null), row('a', null))).toBe(false)
  })

  it('невалидная дата на сервере трактуется как отсутствующая', () => {
    expect(shouldKeepLocal(row('a', 'not-a-date'), row('a', T2))).toBe(false)
  })
})

describe('resolvePull', () => {
  it('новые записи с сервера попадают в toWrite', () => {
    const res = resolvePull('notes', [row('a', T1), row('b', T1)], [], new Set())
    expect(res.toWrite.map((r) => r.id)).toEqual(['a', 'b'])
    expect(res.toDelete).toEqual([])
  })

  it('локальная копия свежее — серверная не перезаписывает её', () => {
    const res = resolvePull('notes', [row('a', T1, { title: 'старое' })], [row('a', T2, { title: 'новое' })], new Set())
    expect(res.toWrite).toEqual([])
    expect(res.toDelete).toEqual([])
  })

  it('серверная копия свежее — локальная перезаписывается', () => {
    const res = resolvePull('notes', [row('a', T2, { title: 'с сервера' })], [row('a', T1, { title: 'локальное' })], new Set())
    expect(res.toWrite).toEqual([row('a', T2, { title: 'с сервера' })])
  })

  it('несохранённая локальная правка (pending) не перетирается', () => {
    const pending = new Set(['notes:a'])
    const res = resolvePull('notes', [row('a', T2, { title: 'с сервера' })], [row('a', T1, { title: 'правка' })], pending)
    expect(res.toWrite).toEqual([])
    expect(res.toDelete).toEqual([])
  })

  it('записи, удалённые на сервере, удаляются локально', () => {
    const res = resolvePull('notes', [row('a', T1)], [row('a', T1), row('b', T1)], new Set())
    expect(res.toDelete).toEqual(['b'])
    expect(res.toWrite.map((r) => r.id)).toEqual(['a'])
  })

  it('запись с pending не удаляется, даже если её нет на сервере', () => {
    const pending = new Set(['notes:b'])
    const res = resolvePull('notes', [], [row('b', T1)], pending)
    expect(res.toDelete).toEqual([])
    expect(res.toWrite).toEqual([])
  })

  it('pending по другой таблице не мешает синхронизации', () => {
    const pending = new Set(['chores:a'])
    const res = resolvePull('notes', [], [row('a', T1)], pending)
    expect(res.toDelete).toEqual(['a'])
  })

  it('пустые списки — нечего делать', () => {
    expect(resolvePull('notes', [], [], new Set())).toEqual({ toWrite: [], toDelete: [] })
  })
})
