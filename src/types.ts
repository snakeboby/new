// Доменные типы, совпадающие со схемой Supabase (supabase/schema.sql)

export type Role = 'owner' | 'member' | 'child' | 'guest'

export interface Household {
  id: string
  name: string
  invite_code: string
  created_by: string
  created_at: string
}

export interface Member {
  id: string
  household_id: string
  user_id: string
  display_name: string
  role: Role
  expires_at?: string | null
  created_at: string
}

export interface ShoppingList {
  id: string
  household_id: string
  title: string
  planned_date: string | null
  created_at: string
  updated_at: string
}

export interface ShoppingItem {
  id: string
  list_id: string
  household_id: string
  name: string
  qty: number
  category: string
  done: boolean
  position: number
  updated_at: string
  updated_by: string
}

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly'

export interface Chore {
  id: string
  household_id: string
  title: string
  assignee_id: string | null
  recurrence: Recurrence
  next_due_at: string | null
  done_at: string | null
  last_done_at: string | null
  updated_at: string
  updated_by: string
}

export interface Note {
  id: string
  household_id: string
  title: string
  body: string
  folder: string
  tags: string[]
  pinned: boolean
  updated_at: string
  updated_by: string
}

export interface ChoreSubtask {
  id: string
  chore_id: string
  household_id: string
  title: string
  done: boolean
  position: number
  updated_at: string
}

export type EventKind = 'birthday' | 'event' | 'payment' | 'other'

export interface CalendarEvent {
  id: string
  household_id: string
  title: string
  date: string
  kind: EventKind
  yearly: boolean
  notes: string
  updated_at: string
  updated_by: string
}

export type AttachmentEntity = 'chore' | 'note'

export interface Attachment {
  id: string
  household_id: string
  entity_type: AttachmentEntity
  entity_id: string
  storage_path: string
  name: string
  mime: string
  size: number
  created_at: string
}

export interface ActivityLogEntry {
  id: string
  household_id: string
  user_id: string | null
  user_name: string
  action: string
  entity_type: string
  entity_id: string
  summary: string
  created_at: string
}

export type DeviceType = 'router' | 'tv' | 'laptop' | 'camera' | 'phone' | 'console' | 'other'
export type DeviceStatus = 'online' | 'offline' | 'unknown'

export interface NetworkDevice {
  id: string
  household_id: string
  name: string
  type: DeviceType
  ip: string
  mac: string
  location: string
  status: DeviceStatus
  last_seen_at: string | null
  notes: string
  /** Сообщать в Telegram, когда устройство (телефон) появляется дома */
  notify_arrival?: boolean
  updated_at: string
}

export interface NetworkCheck {
  id: string
  household_id: string
  device_id: string
  checked_at: string
  is_online: boolean
  latency_ms: number | null
  note: string
}

/** Что есть дома: запасы со сроками годности */
export interface InventoryItem {
  id: string
  household_id: string
  name: string
  qty: number
  unit: string
  category: string
  expires_at: string | null
  location: string
  updated_at: string
  updated_by: string
}

/** Журнал обслуживания дома: когда что делали и когда повторить */
export interface MaintenanceItem {
  id: string
  household_id: string
  title: string
  last_done: string | null
  interval_months: number
  notes: string
  updated_at: string
  updated_by: string
}

/** Замер скорости интернета (пишет сканер дома) */
export interface SpeedTest {
  id: string
  household_id: string
  measured_at: string
  download_mbps: number
  upload_mbps: number
  ping_ms: number | null
  note: string
}

/** Гостевая ссылка на 24 часа */
export interface GuestInvite {
  id: string
  household_id: string
  code: string
  expires_at: string
  created_at: string
}

export type TableName =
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

export type Row =
  | Household
  | Member
  | ShoppingList
  | ShoppingItem
  | Chore
  | ChoreSubtask
  | CalendarEvent
  | Attachment
  | ActivityLogEntry
  | Note
  | NetworkDevice
  | NetworkCheck
  | InventoryItem
  | MaintenanceItem
  | SpeedTest
  | GuestInvite

/** Строка, которая должна уехать в Supabase */
export interface OutboxEntry {
  id?: number
  table: TableName
  record_id: string
  op: 'upsert' | 'delete'
  payload: Record<string, unknown> | null
  household_id: string | null
  created_at: string
  attempts: number
  last_error: string | null
}

/** Отметка о локальном изменении, чтобы не перетирать более свежие данные с сервера */
export interface SyncMeta {
  table: TableName
  record_id: string
  updated_at: string
  dirty: boolean
}

export const SYNC_TABLES: TableName[] = [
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

export const TABLE_LABELS: Record<TableName, string> = {
  households: 'Семьи',
  members: 'Участники',
  shopping_lists: 'Списки покупок',
  shopping_items: 'Товары',
  chores: 'Задачи',
  chore_subtasks: 'Подзадачи',
  events: 'События',
  attachments: 'Вложения',
  activity_log: 'История изменений',
  notes: 'Заметки',
  network_devices: 'Устройства',
  network_checks: 'Проверки сети',
  inventory: 'Что есть дома',
  maintenance: 'Обслуживание дома',
  speed_tests: 'Замеры скорости',
  guest_invites: 'Гостевые приглашения',
}