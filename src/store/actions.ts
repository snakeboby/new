import * as db from '../db/indexeddb'
import { syncEngine } from '../sync/engine'
import { supabase } from '../lib/supabase'
import { inviteCode, nowIso, nextDue, uid } from '../lib/utils'
import { deletePhotosFor } from '../lib/photos'
import type {
  ActivityLogEntry,
  CalendarEvent,
  Chore,
  ChoreSubtask,
  EventKind,
  Member,
  NetworkCheck,
  NetworkDevice,
  Note,
  ShoppingItem,
  ShoppingList,
  TableName,
} from '../types'

export interface Ctx {
  householdId: string
  userId: string
  refresh: () => void
}

async function save<T extends { id: string }>(table: TableName, row: T, ctx: Ctx): Promise<void> {
  await db.putRow(table, row)
  await syncEngine.enqueue(table, row.id, 'upsert', row as unknown as Record<string, unknown>, ctx.householdId)
  ctx.refresh()
}

async function remove(table: TableName, id: string, ctx: Ctx): Promise<void> {
  await db.deleteRow(table, id)
  await syncEngine.enqueue(table, id, 'delete', null, ctx.householdId)
  ctx.refresh()
}

/* ---------- история изменений ---------- */

const ACTIVITY_LIMIT = 400

export async function logActivity(
  ctx: Ctx,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
): Promise<void> {
  try {
    const members = await db.getAll<Member>('members')
    const me = members.find((m) => m.user_id === ctx.userId)
    const entry: ActivityLogEntry = {
      id: uid(),
      household_id: ctx.householdId,
      user_id: ctx.userId,
      user_name: me?.display_name || (ctx.userId === 'local' ? 'Вы' : 'Участник'),
      action,
      entity_type: entityType,
      entity_id: entityId,
      summary,
      created_at: nowIso(),
    }
    await db.putRow('activity_log', entry)
    await syncEngine.enqueue(
      'activity_log',
      entry.id,
      'upsert',
      entry as unknown as Record<string, unknown>,
      ctx.householdId,
    )
    // держим локально только последние ACTIVITY_LIMIT записей
    const all = await db.getAll<ActivityLogEntry>('activity_log')
    if (all.length > ACTIVITY_LIMIT) {
      const extra = all
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(0, all.length - ACTIVITY_LIMIT)
      for (const e of extra) {
        await db.deleteRow('activity_log', e.id)
        await syncEngine.enqueue('activity_log', e.id, 'delete', null, ctx.householdId)
      }
    }
  } catch {
    /* история не должна ломать основные действия */
  }
}

export async function clearActivity(ctx: Ctx): Promise<void> {
  const all = await db.getAll<ActivityLogEntry>('activity_log')
  for (const e of all) {
    await db.deleteRow('activity_log', e.id)
    await syncEngine.enqueue('activity_log', e.id, 'delete', null, ctx.householdId)
  }
  ctx.refresh()
}

/* ---------- списки покупок ---------- */

export async function createList(title: string, ctx: Ctx): Promise<string> {
  const now = nowIso()
  const id = uid()
  await save<ShoppingList>(
    'shopping_lists',
    {
      id,
      household_id: ctx.householdId,
      title: title.trim(),
      planned_date: null,
      created_at: now,
      updated_at: now,
    },
    ctx,
  )
  void logActivity(ctx, 'create', 'shopping_list', id, `Создал(а) список «${title.trim()}»`)
  return id
}

export async function updateList(
  id: string,
  patch: Partial<Pick<ShoppingList, 'title' | 'planned_date'>>,
  ctx: Ctx,
): Promise<void> {
  const row = await db.getById<ShoppingList>('shopping_lists', id)
  if (!row) return
  const next = { ...row, ...patch, updated_at: nowIso() }
  if (patch.title !== undefined) next.title = patch.title.trim()
  await save('shopping_lists', next, ctx)
}

/** Повторить список: новый список с теми же товарами, все отметки «куплено» сброшены */
export async function duplicateList(listId: string, ctx: Ctx): Promise<string | null> {
  const source = await db.getById<ShoppingList>('shopping_lists', listId)
  if (!source) return null
  const now = nowIso()
  const newId = uid()
  await save<ShoppingList>(
    'shopping_lists',
    {
      id: newId,
      household_id: ctx.householdId,
      title: `${source.title} (повтор)`,
      planned_date: null,
      created_at: now,
      updated_at: now,
    },
    ctx,
  )
  const items = (await db.getAll<ShoppingItem>('shopping_items'))
    .filter((i) => i.list_id === listId)
    .sort((a, b) => a.position - b.position)
  let pos = 0
  for (const it of items) {
    await save<ShoppingItem>(
      'shopping_items',
      {
        id: uid(),
        list_id: newId,
        household_id: ctx.householdId,
        name: it.name,
        qty: it.qty,
        category: it.category,
        done: false,
        position: pos++,
        updated_at: now,
        updated_by: ctx.userId,
      },
      ctx,
    )
  }
  void logActivity(
    ctx,
    'duplicate',
    'shopping_list',
    newId,
    `Повторил(а) список «${source.title}» (${items.length} товаров)`,
  )
  return newId
}

export async function deleteList(id: string, ctx: Ctx): Promise<void> {
  const list = await db.getById<ShoppingList>('shopping_lists', id)
  const items = await db.getAll<ShoppingItem>('shopping_items')
  for (const it of items.filter((i) => i.list_id === id)) {
    await db.deleteRow('shopping_items', it.id)
    await syncEngine.enqueue('shopping_items', it.id, 'delete', null, ctx.householdId)
  }
  await remove('shopping_lists', id, ctx)
  void logActivity(ctx, 'delete', 'shopping_list', id, `Удалил(а) список «${list?.title ?? ''}»`)
}

export async function addItem(
  listId: string,
  name: string,
  qty: number,
  category: string,
  ctx: Ctx,
  silent = false,
): Promise<void> {
  const items = await db.getAll<ShoppingItem>('shopping_items')
  const position = items.filter((i) => i.list_id === listId).length
  await save<ShoppingItem>(
    'shopping_items',
    {
      id: uid(),
      list_id: listId,
      household_id: ctx.householdId,
      name: name.trim(),
      qty,
      category: category || 'другое',
      done: false,
      position,
      updated_at: nowIso(),
      updated_by: ctx.userId,
    },
    ctx,
  )
  if (!silent) void logActivity(ctx, 'create', 'shopping_item', listId, `Добавил(а) в покупки: ${name.trim()}`)
}

export async function updateItem(item: ShoppingItem, patch: Partial<ShoppingItem>, ctx: Ctx): Promise<void> {
  await save('shopping_items', { ...item, ...patch, updated_at: nowIso(), updated_by: ctx.userId }, ctx)
  if (patch.done !== undefined && patch.done !== item.done) {
    void logActivity(
      ctx,
      patch.done ? 'check' : 'uncheck',
      'shopping_item',
      item.id,
      patch.done ? `Купил(а): ${item.name}` : `Вернул(а) в список: ${item.name}`,
    )
  }
}

export async function deleteItem(id: string, ctx: Ctx): Promise<void> {
  const item = await db.getById<ShoppingItem>('shopping_items', id)
  await remove('shopping_items', id, ctx)
  void logActivity(ctx, 'delete', 'shopping_item', id, `Удалил(а) товар: ${item?.name ?? ''}`)
}

export async function clearDone(listId: string, ctx: Ctx): Promise<void> {
  const items = await db.getAll<ShoppingItem>('shopping_items')
  const done = items.filter((i) => i.list_id === listId && i.done)
  for (const it of done) {
    await db.deleteRow('shopping_items', it.id)
    await syncEngine.enqueue('shopping_items', it.id, 'delete', null, ctx.householdId)
  }
  ctx.refresh()
  if (done.length) void logActivity(ctx, 'clear', 'shopping_list', listId, `Убрал(а) купленное (${done.length})`)
}

/* ---------- задачи ---------- */

export async function createChore(
  input: {
    title: string
    assigneeId: string | null
    recurrence: Chore['recurrence']
    nextDueAt: string | null
  },
  ctx: Ctx,
): Promise<string> {
  const now = nowIso()
  const id = uid()
  await save<Chore>(
    'chores',
    {
      id,
      household_id: ctx.householdId,
      title: input.title.trim(),
      assignee_id: input.assigneeId,
      recurrence: input.recurrence,
      next_due_at: input.nextDueAt,
      done_at: null,
      last_done_at: null,
      updated_at: now,
      updated_by: ctx.userId,
    },
    ctx,
  )
  void logActivity(ctx, 'create', 'chore', id, `Добавил(а) задачу «${input.title.trim()}»`)
  return id
}

export async function updateChore(chore: Chore, patch: Partial<Chore>, ctx: Ctx): Promise<void> {
  await save('chores', { ...chore, ...patch, updated_at: nowIso(), updated_by: ctx.userId }, ctx)
}

export async function deleteChore(id: string, ctx: Ctx): Promise<void> {
  const chore = await db.getById<Chore>('chores', id)
  const subtasks = await db.getAll<ChoreSubtask>('chore_subtasks')
  for (const s of subtasks.filter((x) => x.chore_id === id)) {
    await db.deleteRow('chore_subtasks', s.id)
    await syncEngine.enqueue('chore_subtasks', s.id, 'delete', null, ctx.householdId)
  }
  await deletePhotosFor('chore', id, ctx)
  await remove('chores', id, ctx)
  void logActivity(ctx, 'delete', 'chore', id, `Удалил(а) задачу «${chore?.title ?? ''}»`)
}

/**
 * Отметка выполнения: для повторяющихся задач сдвигает next_due_at и сбрасывает подзадачи,
 * для однократных просто фиксирует done_at.
 */
export async function completeChore(chore: Chore, ctx: Ctx): Promise<void> {
  const now = nowIso()
  if (chore.recurrence === 'none') {
    await updateChore(chore, { done_at: now, last_done_at: now }, ctx)
  } else {
    const base =
      chore.next_due_at && Date.parse(chore.next_due_at) > Date.now() ? chore.next_due_at : now
    await updateChore(chore, { last_done_at: now, next_due_at: nextDue(base, chore.recurrence) }, ctx)
    // Чек-лист снова готов к следующему циклу
    const subtasks = await db.getAll<ChoreSubtask>('chore_subtasks')
    for (const s of subtasks.filter((x) => x.chore_id === chore.id && x.done)) {
      await save('chore_subtasks', { ...s, done: false, updated_at: now }, ctx)
    }
  }
  void logActivity(ctx, 'complete', 'chore', chore.id, `Выполнил(а) задачу «${chore.title}»`)
}

export async function reopenChore(chore: Chore, ctx: Ctx): Promise<void> {
  await updateChore(chore, { done_at: null }, ctx)
}

/* ---------- подзадачи (чек-листы) ---------- */

export async function addSubtask(choreId: string, title: string, ctx: Ctx): Promise<void> {
  const all = await db.getAll<ChoreSubtask>('chore_subtasks')
  const position = all.filter((s) => s.chore_id === choreId).length
  await save<ChoreSubtask>(
    'chore_subtasks',
    {
      id: uid(),
      chore_id: choreId,
      household_id: ctx.householdId,
      title: title.trim(),
      done: false,
      position,
      updated_at: nowIso(),
    },
    ctx,
  )
}

export async function toggleSubtask(subtask: ChoreSubtask, ctx: Ctx): Promise<void> {
  await save('chore_subtasks', { ...subtask, done: !subtask.done, updated_at: nowIso() }, ctx)
}

export async function deleteSubtask(id: string, ctx: Ctx): Promise<void> {
  await remove('chore_subtasks', id, ctx)
}

/* ---------- заметки ---------- */

export async function createNote(
  input: { title: string; body: string; folder?: string; tags?: string[]; pinned?: boolean },
  ctx: Ctx,
): Promise<string> {
  const id = uid()
  await save<Note>(
    'notes',
    {
      id,
      household_id: ctx.householdId,
      title: input.title.trim(),
      body: input.body,
      folder: (input.folder ?? '').trim(),
      tags: input.tags ?? [],
      pinned: Boolean(input.pinned),
      updated_at: nowIso(),
      updated_by: ctx.userId,
    },
    ctx,
  )
  void logActivity(ctx, 'create', 'note', id, `Создал(а) заметку «${input.title.trim() || 'Без названия'}»`)
  return id
}

export async function updateNote(note: Note, patch: Partial<Note>, ctx: Ctx): Promise<void> {
  await save('notes', { ...note, ...patch, updated_at: nowIso(), updated_by: ctx.userId }, ctx)
}

export async function deleteNote(id: string, ctx: Ctx): Promise<void> {
  const note = await db.getById<Note>('notes', id)
  await remove('notes', id, ctx)
  void logActivity(ctx, 'delete', 'note', id, `Удалил(а) заметку «${note?.title || 'Без названия'}»`)
}

/* ---------- события календаря ---------- */

export async function createEvent(
  input: { title: string; date: string; kind: EventKind; yearly: boolean; notes: string },
  ctx: Ctx,
): Promise<string> {
  const id = uid()
  await save<CalendarEvent>(
    'events',
    {
      id,
      household_id: ctx.householdId,
      title: input.title.trim(),
      date: input.date,
      kind: input.kind,
      yearly: input.yearly,
      notes: input.notes,
      updated_at: nowIso(),
      updated_by: ctx.userId,
    },
    ctx,
  )
  void logActivity(ctx, 'create', 'event', id, `Добавил(а) событие «${input.title.trim()}» на ${input.date}`)
  return id
}

export async function updateEvent(
  event: CalendarEvent,
  patch: Partial<CalendarEvent>,
  ctx: Ctx,
): Promise<void> {
  await save('events', { ...event, ...patch, updated_at: nowIso(), updated_by: ctx.userId }, ctx)
}

export async function deleteEvent(id: string, ctx: Ctx): Promise<void> {
  const ev = await db.getById<CalendarEvent>('events', id)
  await remove('events', id, ctx)
  void logActivity(ctx, 'delete', 'event', id, `Удалил(а) событие «${ev?.title ?? ''}»`)
}

/* ---------- домашняя сеть ---------- */

export async function createDevice(
  input: {
    name: string
    type: NetworkDevice['type']
    ip: string
    mac: string
    location: string
    notes: string
  },
  ctx: Ctx,
): Promise<void> {
  await save<NetworkDevice>(
    'network_devices',
    {
      id: uid(),
      household_id: ctx.householdId,
      name: input.name.trim(),
      type: input.type,
      ip: input.ip.trim(),
      mac: input.mac.trim(),
      location: input.location.trim(),
      status: 'unknown',
      last_seen_at: null,
      notes: input.notes,
      updated_at: nowIso(),
    },
    ctx,
  )
}

export async function updateDevice(
  device: NetworkDevice,
  patch: Partial<NetworkDevice>,
  ctx: Ctx,
): Promise<void> {
  await save('network_devices', { ...device, ...patch, updated_at: nowIso() }, ctx)
}

export async function deleteDevice(device: NetworkDevice, ctx: Ctx): Promise<void> {
  const checks = await db.getAll<NetworkCheck>('network_checks')
  for (const c of checks.filter((x) => x.device_id === device.id)) {
    await db.deleteRow('network_checks', c.id)
    await syncEngine.enqueue('network_checks', c.id, 'delete', null, ctx.householdId)
  }
  await remove('network_devices', device.id, ctx)
}

/** Ручная отметка статуса + запись в журнал проверок */
export async function setDeviceStatus(
  device: NetworkDevice,
  isOnline: boolean,
  note: string,
  ctx: Ctx,
  latencyMs: number | null = null,
): Promise<void> {
  const now = nowIso()
  await updateDevice(device, { status: isOnline ? 'online' : 'offline', last_seen_at: now }, ctx)
  await save<NetworkCheck>(
    'network_checks',
    {
      id: uid(),
      household_id: ctx.householdId,
      device_id: device.id,
      checked_at: now,
      is_online: isOnline,
      latency_ms: latencyMs,
      note: note.trim(),
    },
    ctx,
  )
}

export async function deleteCheck(check: NetworkCheck, ctx: Ctx): Promise<void> {
  await remove('network_checks', check.id, ctx)
}

/* ---------- что есть дома ---------- */

export async function createInventoryItem(
  input: {
    name: string
    qty: number
    unit: string
    category: string
    expires_at: string | null
    location: string
  },
  ctx: Ctx,
): Promise<string> {
  const id = uid()
  await save(
    'inventory',
    {
      id,
      household_id: ctx.householdId,
      name: input.name.trim(),
      qty: input.qty,
      unit: input.unit.trim() || 'шт',
      category: input.category,
      expires_at: input.expires_at,
      location: input.location.trim(),
      updated_at: nowIso(),
      updated_by: ctx.userId,
    },
    ctx,
  )
  void logActivity(ctx, 'create', 'inventory', id, `Добавил(а) в запасы: ${input.name.trim()}`)
  return id
}

export async function updateInventoryItem(
  item: import('../types').InventoryItem,
  patch: Partial<import('../types').InventoryItem>,
  ctx: Ctx,
): Promise<void> {
  await save('inventory', { ...item, ...patch, updated_at: nowIso(), updated_by: ctx.userId }, ctx)
}

export async function deleteInventoryItem(id: string, ctx: Ctx): Promise<void> {
  const item = await db.getById<import('../types').InventoryItem>('inventory', id)
  await remove('inventory', id, ctx)
  void logActivity(ctx, 'delete', 'inventory', id, `Убрал(а) из запасов: ${item?.name ?? ''}`)
}

/** Добавить товар из запасов в список покупок (по умолчанию — в список «Докупить») */
export async function addInventoryToShopping(item: import('../types').InventoryItem, ctx: Ctx): Promise<void> {
  const lists = await db.getAll<ShoppingList>('shopping_lists')
  let list: ShoppingList | undefined = lists.find((l) => l.title === 'Докупить') ?? lists[0]
  if (!list) {
    const id = await createList('Докупить', ctx)
    list = await db.getById<ShoppingList>('shopping_lists', id)
  }
  if (!list) return
  await addItem(list.id, item.name, item.qty || 1, item.category || 'другое', ctx, true)
  void logActivity(ctx, 'create', 'shopping_item', list.id, `Докупить (из запасов): ${item.name}`)
}

/* ---------- обслуживание дома ---------- */

export async function createMaintenance(
  input: { title: string; last_done: string | null; interval_months: number; notes: string },
  ctx: Ctx,
): Promise<string> {
  const id = uid()
  await save(
    'maintenance',
    {
      id,
      household_id: ctx.householdId,
      title: input.title.trim(),
      last_done: input.last_done,
      interval_months: input.interval_months,
      notes: input.notes,
      updated_at: nowIso(),
      updated_by: ctx.userId,
    },
    ctx,
  )
  void logActivity(ctx, 'create', 'maintenance', id, `Добавил(а) в обслуживание: ${input.title.trim()}`)
  return id
}

export async function updateMaintenance(
  item: import('../types').MaintenanceItem,
  patch: Partial<import('../types').MaintenanceItem>,
  ctx: Ctx,
): Promise<void> {
  await save('maintenance', { ...item, ...patch, updated_at: nowIso(), updated_by: ctx.userId }, ctx)
}

export async function markMaintenanceDone(item: import('../types').MaintenanceItem, ctx: Ctx): Promise<void> {
  const today = new Date().toISOString().slice(0, 10)
  await updateMaintenance(item, { last_done: today }, ctx)
  void logActivity(ctx, 'complete', 'maintenance', item.id, `Обслуживание: ${item.title}`)
}

export async function deleteMaintenance(id: string, ctx: Ctx): Promise<void> {
  const item = await db.getById<import('../types').MaintenanceItem>('maintenance', id)
  await remove('maintenance', id, ctx)
  void logActivity(ctx, 'delete', 'maintenance', id, `Убрал(а) из обслуживания: ${item?.title ?? ''}`)
}

/* ---------- гостевые приглашения ---------- */

export async function createGuestInvite(ctx: Ctx, hours = 24): Promise<import('../types').GuestInvite> {
  const now = new Date()
  const invite = {
    id: uid(),
    household_id: ctx.householdId,
    code: inviteCode(),
    expires_at: new Date(now.getTime() + hours * 3_600_000).toISOString(),
    created_at: now.toISOString(),
  }
  await save('guest_invites', invite, ctx)
  void logActivity(ctx, 'create', 'guest_invite', invite.id, `Создал(а) гостевой доступ на ${hours} ч`)
  return invite
}

export async function deleteGuestInvite(id: string, ctx: Ctx): Promise<void> {
  await remove('guest_invites', id, ctx)
}

/* ---------- семья ---------- */

export async function regenerateInviteCode(ctx: Ctx): Promise<string> {
  const code = inviteCode()
  if (!supabase) throw new Error('Supabase не настроен')
  const { error } = await supabase.from('households').update({ invite_code: code }).eq('id', ctx.householdId)
  if (error) throw new Error(error.message)
  ctx.refresh()
  return code
}