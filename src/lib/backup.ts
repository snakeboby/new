import * as db from '../db/indexeddb'
import { SYNC_TABLES, type Row, type TableName } from '../types'

const BACKUP_VERSION = 1
const APP_ID = 'astra-home'
/** Идентификатор бэкапов старого названия — принимаем для обратной совместимости */
const LEGACY_APP_ID = 'household-helper'

export interface BackupFile {
  app: string
  version: number
  exported_at: string
  household_id: string | null
  data: Partial<Record<TableName, Row[]>>
}

export async function exportBackup(householdId: string | null): Promise<BackupFile> {
  const data: Partial<Record<TableName, Row[]>> = {}
  for (const table of SYNC_TABLES) {
    data[table] = await db.getAll<Row>(table)
  }
  return {
    app: APP_ID,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    household_id: householdId,
    data,
  }
}

export function downloadBackup(householdId: string | null): void {
  void exportBackup(householdId).then((backup) => {
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
    a.href = url
    a.download = `astra-home-backup-${stamp}.json`
    a.click()
    URL.revokeObjectURL(url)
  })
}

export interface ImportReport {
  imported: number
  skipped: number
  tables: Array<{ table: TableName; count: number }>
}

/**
 * Импорт резервной копии: записи кладутся в IndexedDB и в очередь отправки,
 * т.е. работают и офлайн, и с последующей синхронизацией.
 * Дубликаты по id пропускаются, если они уже есть локально.
 */
export async function importBackup(
  json: string,
  householdId: string,
  onEnqueue: (table: TableName, id: string, row: Record<string, unknown>, householdId: string) => Promise<void>,
): Promise<ImportReport> {
  const parsed = JSON.parse(json) as BackupFile
  if (parsed.app !== APP_ID && parsed.app !== LEGACY_APP_ID) {
    throw new Error('Это не резервная копия Astra Home')
  }

  const report: ImportReport = { imported: 0, skipped: 0, tables: [] }
  for (const table of SYNC_TABLES) {
    const rows = parsed.data?.[table]
    if (!Array.isArray(rows) || !rows.length) continue
    let count = 0
    for (const row of rows) {
      if (!row || typeof row.id !== 'string') {
        report.skipped++
        continue
      }
      const existing = await db.getById(table, row.id)
      if (existing) {
        report.skipped++
        continue
      }
      const fixed = normalizeImportedRow(table, row as unknown as Record<string, unknown>, householdId)
      await db.putRow(table, fixed as unknown as Row)
      await onEnqueue(table, row.id, fixed as Record<string, unknown>, householdId)
      count++
      report.imported++
    }
    if (count) report.tables.push({ table, count })
  }
  return report
}

/** Подставляет значения новых полей для резервных копий старых версий */
function normalizeImportedRow(
  table: TableName,
  row: Record<string, unknown>,
  householdId: string,
): Record<string, unknown> {
  const fixed: Record<string, unknown> = { ...row, household_id: householdId }
  if (table === 'shopping_lists' && fixed.planned_date === undefined) fixed.planned_date = null
  if (table === 'notes') {
    if (fixed.folder === undefined) fixed.folder = ''
    if (!Array.isArray(fixed.tags)) fixed.tags = []
    if (fixed.pinned === undefined) fixed.pinned = false
  }
  return fixed
}