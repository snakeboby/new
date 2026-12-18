/**
 * Чистая логика слияния при синхронизации (pull).
 * Вынесена из engine.ts, чтобы покрывать её тестами без сети и IndexedDB.
 */

export type SyncRow = Record<string, unknown>

/**
 * true, если локальная копия свежее серверной и её нельзя перетирать.
 * Записи без валидного updated_at считаются «старыми»: серверная версия
 * (если у неё дата есть) побеждает, а если даты нет ни у кого — пишем серверную.
 */
export function shouldKeepLocal(remote: SyncRow, local: SyncRow): boolean {
  const r = Date.parse(String(remote.updated_at ?? ''))
  const l = Date.parse(String(local.updated_at ?? ''))
  if (Number.isNaN(r)) return false
  if (Number.isNaN(l)) return true
  return l > r
}

export interface PullDecision {
  /** строки с сервера, которые нужно записать в локальную БД */
  toWrite: SyncRow[]
  /** id локальных записей, которых уже нет на сервере (удалить локально) */
  toDelete: string[]
}

/**
 * Решает, что делать с одной таблицей после загрузки строк с сервера.
 *
 * Правила:
 *  - запись с несохранённой локальной правкой (есть в outbox) не трогаем —
 *    ни перезаписываем, ни удаляем;
 *  - если локальная копия свежее серверной — оставляем локальную;
 *  - иначе пишем серверную версию (она же подтянет удалённые поля);
 *  - локальные записи, которых нет на сервере, удаляем (кроме несохранённых).
 */
export function resolvePull(
  table: string,
  remoteRows: SyncRow[],
  localRows: SyncRow[],
  pendingKeys: Set<string>,
): PullDecision {
  const toWrite: SyncRow[] = []
  const remoteIds = new Set<string>()
  const localById = new Map<string, SyncRow>()

  for (const row of localRows) localById.set(String(row.id), row)

  for (const row of remoteRows) {
    const id = String(row.id)
    remoteIds.add(id)
    if (pendingKeys.has(`${table}:${id}`)) continue
    const localRow = localById.get(id)
    if (localRow && shouldKeepLocal(row, localRow)) continue
    toWrite.push(row)
  }

  const toDelete: string[] = []
  for (const localRow of localRows) {
    const id = String(localRow.id)
    if (remoteIds.has(id)) continue
    if (pendingKeys.has(`${table}:${id}`)) continue
    toDelete.push(id)
  }

  return { toWrite, toDelete }
}
